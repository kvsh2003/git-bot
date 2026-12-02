import mongoose from "mongoose";
import { BackgroundJobModel, type IBackgroundJob } from "@/models/BackgroundJob";
import type { JobType } from "@/constants";
import { getEnv, isPreviewDeploymentBlocked } from "@/config/env";
import { logger } from "@/lib/logger";
import {
  getQueueTopicForJobType,
  publishToVercelQueue,
} from "@/lib/queue/vercel-queue";
import { dispatchCentralWorker } from "@/services/job-dispatch.service";

export interface EnqueueJobInput {
  type: JobType;
  idempotencyKey: string;
  lockKey?: string;
  priority?: number;
  organizationId?: string | mongoose.Types.ObjectId;
  repositoryId?: string | mongoose.Types.ObjectId;
  pullRequestId?: string | mongoose.Types.ObjectId;
  payload: Record<string, unknown>;
  delayMs?: number;
  maxAttempts?: number;
  timeoutMs?: number;
  correlationId?: string;
  skipQueuePublish?: boolean;
}

export async function publishOutboxJob(
  job: IBackgroundJob,
  delayMs = 0
): Promise<{ published: boolean; messageId: string | null; error?: string }> {
  const topic = (job.queueTopic as ReturnType<typeof getQueueTopicForJobType>) || getQueueTopicForJobType(job.type);
  const delaySeconds = delayMs > 0 ? Math.ceil(delayMs / 1000) : 0;

  try {
    const res = await publishToVercelQueue({
      topic,
      envelope: {
        jobId: job._id.toString(),
        type: job.type,
        organizationId: job.organizationId?.toString(),
        correlationId: job.correlationId,
      },
      idempotencyKey: `${job.idempotencyKey}:pub-${(job.publishAttempts || 0) + 1}`,
      delaySeconds,
    });

    await BackgroundJobModel.updateOne(
      { _id: job._id },
      {
        $set: {
          publishedToQueue: true,
          publishedAt: new Date(),
          queueTopic: topic,
          queueMessageId: res.messageId,
        },
        $inc: { publishAttempts: 1 },
      }
    );

    return { published: true, messageId: res.messageId };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    logger.error(
      {
        jobId: job._id.toString(),
        jobType: job.type,
        topic,
        err: errMsg,
      },
      "Failed to publish job to Vercel Queue; retained in MongoDB transactional outbox for cron recovery"
    );

    await BackgroundJobModel.updateOne(
      { _id: job._id },
      {
        $set: {
          publishedToQueue: false,
          queueTopic: topic,
          lastError: `Queue publish deferred: ${errMsg.slice(0, 500)}`,
        },
        $inc: { publishAttempts: 1 },
      }
    ).catch(() => {});

    return { published: false, messageId: null, error: errMsg };
  }
}

export async function enqueueJob(input: EnqueueJobInput): Promise<{
  job: IBackgroundJob;
  created: boolean;
  publishedToQueue: boolean;
  queueMessageId?: string | null;
}> {
  const env = getEnv();
  const nextRunAt = new Date(Date.now() + (input.delayMs ?? 0));
  const topic = getQueueTopicForJobType(input.type);
  const processor = env.JOB_PROCESSOR;

  let job: IBackgroundJob;
  let created = false;

  try {
    job = await BackgroundJobModel.create({
      type: input.type,
      status: "PENDING",
      priority: input.priority ?? 50,
      idempotencyKey: input.idempotencyKey,
      lockKey: input.lockKey,
      processor,
      queueTopic: topic,
      publishedToQueue: false,
      publishAttempts: 0,
      organizationId: input.organizationId,
      repositoryId: input.repositoryId,
      pullRequestId: input.pullRequestId,
      payload: input.payload,
      attempts: 0,
      maxAttempts: input.maxAttempts ?? env.JOB_MAX_ATTEMPTS,
      nextRunAt,
      timeoutMs: input.timeoutMs ?? 50_000,
      correlationId: input.correlationId,
    });
    created = true;
  } catch (err: unknown) {
    const mongoErr = err as { code?: number };
    if (mongoErr?.code === 11000) {
      const existing = await BackgroundJobModel.findOne({
        idempotencyKey: input.idempotencyKey,
      });
      if (existing) {
        return {
          job: existing,
          created: false,
          publishedToQueue: Boolean(existing.publishedToQueue),
          queueMessageId: existing.queueMessageId ?? null,
        };
      }
    }
    throw err;
  }

  // Cancel obsolete pending AI review / conflict / policy jobs for older commits on the same PR
  if (
    created &&
    input.pullRequestId &&
    (input.type === "AI_CODE_REVIEW" ||
      input.type === "CONFLICT_DETECTION" ||
      input.type === "POLICY_EVALUATION") &&
    typeof input.payload.headSha === "string"
  ) {
    await BackgroundJobModel.updateMany(
      {
        _id: { $ne: job._id },
        pullRequestId: input.pullRequestId,
        type: input.type,
        status: "PENDING",
        "payload.headSha": { $exists: true, $ne: input.payload.headSha },
      },
      {
        $set: {
          status: "CANCELLED",
          completedAt: new Date(),
          lastError: `Superseded by newer commit ${input.payload.headSha.slice(0, 7)}`,
        },
      }
    ).catch(() => {});
  }

  // Zero-cost GitHub Actions worker dispatch (coalesced, budget-enforced, never loses pending jobs)
  if (
    processor === "github-actions" &&
    !input.skipQueuePublish &&
    !isPreviewDeploymentBlocked()
  ) {
    const dispatchRes = await dispatchCentralWorker({
      trigger: input.type === "WEBHOOK_PROCESSING" ? "webhook" : "job_enqueue",
      jobId: job._id.toString(),
      eventType:
        typeof input.payload.eventType === "string"
          ? input.payload.eventType
          : input.type,
      deliveryId:
        typeof input.payload.deliveryId === "string"
          ? input.payload.deliveryId
          : undefined,
      correlationId: input.correlationId,
    });
    const accepted = Boolean(dispatchRes.dispatched || dispatchRes.coalesced);
    if (accepted) {
      await BackgroundJobModel.updateOne(
        { _id: job._id },
        {
          $set: {
            publishedToQueue: true,
            publishedAt: new Date(),
            queueTopic: "github-actions",
          },
          $inc: { publishAttempts: 1 },
        }
      ).catch(() => {});
    }
    return {
      job,
      created,
      publishedToQueue: accepted,
      queueMessageId: dispatchRes.dispatched ? `gh-actions:${job._id.toString()}` : null,
    };
  }

  // Optional Vercel Queues mode when explicitly configured
  if (
    processor === "vercel" &&
    !input.skipQueuePublish &&
    !isPreviewDeploymentBlocked()
  ) {
    const pub = await publishOutboxJob(job, input.delayMs ?? 0);
    return {
      job,
      created,
      publishedToQueue: pub.published,
      queueMessageId: pub.messageId,
    };
  }

  return { job, created, publishedToQueue: false, queueMessageId: null };
}

export async function acquireNextJob(
  workerId: string,
  allowedTypes?: JobType[]
): Promise<IBackgroundJob | null> {
  const env = getEnv();
  const now = new Date();
  const leaseExpiresAt = new Date(now.getTime() + env.JOB_LEASE_SECONDS * 1000);

  const activeLockKeys = await BackgroundJobModel.distinct("lockKey", {
    status: "RUNNING",
    lockKey: { $exists: true, $ne: null },
    leaseExpiresAt: { $gt: now },
  });

  const query: Record<string, unknown> = {
    status: "PENDING",
    nextRunAt: { $lte: now },
  };

  if (allowedTypes && allowedTypes.length > 0) {
    query.type = { $in: allowedTypes };
  }

  if (activeLockKeys.length > 0) {
    query.$or = [
      { lockKey: { $exists: false } },
      { lockKey: null },
      { lockKey: { $nin: activeLockKeys } },
    ];
  }

  return BackgroundJobModel.findOneAndUpdate(
    query,
    {
      $set: {
        status: "RUNNING",
        leaseOwner: workerId,
        leaseExpiresAt,
        heartbeatAt: now,
        startedAt: now,
      },
      $inc: { attempts: 1 },
    },
    {
      sort: { priority: -1, nextRunAt: 1, createdAt: 1 },
      returnDocument: "after",
    }
  );
}

export async function renewJobLease(jobId: string, workerId: string): Promise<boolean> {
  const env = getEnv();
  const now = new Date();
  const leaseExpiresAt = new Date(now.getTime() + env.JOB_LEASE_SECONDS * 1000);

  const res = await BackgroundJobModel.updateOne(
    { _id: jobId, status: "RUNNING", leaseOwner: workerId },
    { $set: { leaseExpiresAt, heartbeatAt: now } }
  );
  return res.modifiedCount > 0;
}

export async function completeJob(
  jobId: string,
  workerId: string,
  result?: Record<string, unknown>,
  durationMs?: number
): Promise<void> {
  await BackgroundJobModel.updateOne(
    { _id: jobId, leaseOwner: workerId },
    {
      $set: {
        status: "COMPLETED",
        completedAt: new Date(),
        ...(durationMs !== undefined ? { durationMs } : {}),
        result: result ?? {},
        leaseOwner: undefined,
        leaseExpiresAt: undefined,
      },
    }
  );
}

export function computeBackoffMs(attempt: number, baseMs = 5000, maxMs = 900_000): number {
  const exponential = Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attempt - 1)));
  const jitter = Math.floor(Math.random() * Math.min(3000, exponential * 0.2));
  return exponential + jitter;
}

export async function failJob(
  job: IBackgroundJob,
  workerId: string,
  errorMessage: string,
  retryable = true
): Promise<"PENDING" | "DEAD_LETTER"> {
  const now = new Date();
  const shouldDeadLetter = !retryable || job.attempts >= job.maxAttempts;
  const nextStatus = shouldDeadLetter ? "DEAD_LETTER" : "PENDING";
  const nextRunAt = shouldDeadLetter
    ? now
    : new Date(now.getTime() + computeBackoffMs(job.attempts));

  await BackgroundJobModel.updateOne(
    { _id: job._id, leaseOwner: workerId },
    {
      $set: {
        status: nextStatus,
        lastError: errorMessage.slice(0, 2000),
        nextRunAt,
        leaseOwner: undefined,
        leaseExpiresAt: undefined,
      },
      $push: {
        errorHistory: {
          attempt: job.attempts,
          message: errorMessage.slice(0, 1000),
          at: now,
        },
      },
    }
  );

  return nextStatus;
}

export async function recoverStaleJobs(): Promise<number> {
  const env = getEnv();
  const now = new Date();
  const staleJobs = await BackgroundJobModel.find({
    status: "RUNNING",
    leaseExpiresAt: { $lt: now },
  }).limit(100);

  let recovered = 0;
  for (const job of staleJobs) {
    const nextStatus = job.attempts >= job.maxAttempts ? "DEAD_LETTER" : "PENDING";
    const nextRunAt =
      nextStatus === "DEAD_LETTER"
        ? now
        : new Date(now.getTime() + computeBackoffMs(job.attempts));

    const res = await BackgroundJobModel.updateOne(
      { _id: job._id, status: "RUNNING", leaseExpiresAt: { $lt: now } },
      {
        $set: {
          status: nextStatus,
          publishedToQueue: false,
          lastError: "Serverless function / worker lease expired — recovered by monitor",
          nextRunAt,
          leaseOwner: undefined,
          leaseExpiresAt: undefined,
        },
        $push: {
          errorHistory: {
            attempt: job.attempts,
            message: "Lease expired before completion (function timeout or crash)",
            at: now,
          },
        },
      }
    );

    if (res.modifiedCount > 0) {
      recovered += 1;
      if (
        nextStatus === "PENDING" &&
        env.JOB_PROCESSOR === "vercel" &&
        !isPreviewDeploymentBlocked()
      ) {
        await publishOutboxJob(job, Math.max(0, nextRunAt.getTime() - Date.now())).catch(() => {});
      }
    }
  }

  if (recovered > 0) {
    logger.warn({ recovered }, "Recovered stale background jobs with expired leases");
  }
  return recovered;
}

export async function republishOutboxJobs(limit = 50): Promise<{
  scanned: number;
  published: number;
  failed: number;
}> {
  const env = getEnv();
  if (isPreviewDeploymentBlocked()) {
    return { scanned: 0, published: 0, failed: 0 };
  }

  if (env.JOB_PROCESSOR === "github-actions") {
    const now = new Date();
    const pendingCount = await BackgroundJobModel.countDocuments({
      status: "PENDING",
      nextRunAt: { $lte: new Date(now.getTime() + 60_000) },
    });
    if (pendingCount === 0) {
      return { scanned: 0, published: 0, failed: 0 };
    }
    const dispatchRes = await dispatchCentralWorker({
      trigger: "cron_reconcile",
      eventType: "outbox_republish",
    });
    if (dispatchRes.dispatched || dispatchRes.coalesced) {
      await BackgroundJobModel.updateMany(
        {
          status: "PENDING",
          publishedToQueue: { $ne: true },
          nextRunAt: { $lte: new Date(now.getTime() + 60_000) },
        },
        {
          $set: {
            publishedToQueue: true,
            publishedAt: now,
            queueTopic: "github-actions",
          },
          $inc: { publishAttempts: 1 },
        }
      ).catch(() => {});
      return { scanned: pendingCount, published: pendingCount, failed: 0 };
    }
    return { scanned: pendingCount, published: 0, failed: pendingCount };
  }

  if (env.JOB_PROCESSOR !== "vercel") {
    return { scanned: 0, published: 0, failed: 0 };
  }

  const now = new Date();
  const unpublished = await BackgroundJobModel.find({
    status: "PENDING",
    publishedToQueue: { $ne: true },
    nextRunAt: { $lte: new Date(now.getTime() + 60_000) },
  })
    .sort({ priority: -1, createdAt: 1 })
    .limit(limit);

  let published = 0;
  let failed = 0;

  for (const job of unpublished) {
    const delayMs = Math.max(0, new Date(job.nextRunAt).getTime() - Date.now());
    const res = await publishOutboxJob(job, delayMs);
    if (res.published) published += 1;
    else failed += 1;
  }

  return { scanned: unpublished.length, published, failed };
}

export async function manualRetryJob(jobId: string): Promise<IBackgroundJob | null> {
  const env = getEnv();
  const updated = await BackgroundJobModel.findOneAndUpdate(
    { _id: jobId, status: { $in: ["FAILED", "DEAD_LETTER"] } },
    {
      $set: {
        status: "PENDING",
        attempts: 0,
        publishedToQueue: false,
        nextRunAt: new Date(),
        leaseOwner: undefined,
        leaseExpiresAt: undefined,
        lastError: undefined,
      },
    },
    { returnDocument: "after" }
  );

  if (updated && !isPreviewDeploymentBlocked()) {
    if (env.JOB_PROCESSOR === "github-actions") {
      await dispatchCentralWorker({
        trigger: "manual",
        jobId: updated._id.toString(),
        eventType: updated.type,
      });
    } else if (env.JOB_PROCESSOR === "vercel") {
      await publishOutboxJob(updated, 0);
    }
  }

  return updated;
}

export async function cancelPendingJob(jobId: string): Promise<IBackgroundJob | null> {
  return BackgroundJobModel.findOneAndUpdate(
    { _id: jobId, status: "PENDING" },
    {
      $set: {
        status: "CANCELLED",
        completedAt: new Date(),
      },
    },
    { returnDocument: "after" }
  );
}

export async function getQueueHealthSummary() {
  const [counts, outboxCount, retryAndTiming] = await Promise.all([
    BackgroundJobModel.aggregate<{ _id: string; count: number }>([
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    BackgroundJobModel.countDocuments({
      status: "PENDING",
      publishedToQueue: { $ne: true },
    }),
    BackgroundJobModel.aggregate<{
      avgDurationMs: number;
      totalRetries: number;
    }>([
      {
        $group: {
          _id: null,
          avgDurationMs: {
            $avg: {
              $cond: [{ $gt: ["$durationMs", 0] }, "$durationMs", null],
            },
          },
          totalRetries: {
            $sum: {
              $max: [0, { $subtract: ["$attempts", 1] }],
            },
          },
        },
      },
    ]),
  ]);

  const map: Record<string, number> = {
    PENDING: 0,
    RUNNING: 0,
    COMPLETED: 0,
    FAILED: 0,
    DEAD_LETTER: 0,
    CANCELLED: 0,
    UNPUBLISHED_OUTBOX: outboxCount,
    AVG_DURATION_MS: Math.round(retryAndTiming[0]?.avgDurationMs ?? 0),
    TOTAL_RETRIES: retryAndTiming[0]?.totalRetries ?? 0,
  };
  for (const row of counts) {
    map[row._id] = row.count;
  }
  return map;
}
