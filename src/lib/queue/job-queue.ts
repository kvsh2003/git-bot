import mongoose from "mongoose";
import { BackgroundJobModel, type IBackgroundJob } from "@/models/BackgroundJob";
import type { JobType } from "@/constants";
import { getEnv } from "@/config/env";
import { logger } from "@/lib/logger";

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
}

export async function enqueueJob(input: EnqueueJobInput): Promise<{
  job: IBackgroundJob;
  created: boolean;
}> {
  const env = getEnv();
  const nextRunAt = new Date(Date.now() + (input.delayMs ?? 0));

  try {
    const job = await BackgroundJobModel.create({
      type: input.type,
      status: "PENDING",
      priority: input.priority ?? 50,
      idempotencyKey: input.idempotencyKey,
      lockKey: input.lockKey,
      organizationId: input.organizationId,
      repositoryId: input.repositoryId,
      pullRequestId: input.pullRequestId,
      payload: input.payload,
      attempts: 0,
      maxAttempts: input.maxAttempts ?? env.JOB_MAX_ATTEMPTS,
      nextRunAt,
      timeoutMs: input.timeoutMs ?? 120_000,
      correlationId: input.correlationId,
    });
    return { job, created: true };
  } catch (err: unknown) {
    // Handle duplicate idempotency key gracefully
    const mongoErr = err as { code?: number };
    if (mongoErr?.code === 11000) {
      const existing = await BackgroundJobModel.findOne({
        idempotencyKey: input.idempotencyKey,
      });
      if (existing) {
        return { job: existing, created: false };
      }
    }
    throw err;
  }
}

export async function acquireNextJob(
  workerId: string,
  allowedTypes?: JobType[]
): Promise<IBackgroundJob | null> {
  const env = getEnv();
  const now = new Date();
  const leaseExpiresAt = new Date(now.getTime() + env.JOB_LEASE_SECONDS * 1000);

  // Find active lockKeys currently held by RUNNING jobs so we preserve per-PR/per-repo serialization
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

  const job = await BackgroundJobModel.findOneAndUpdate(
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

  return job;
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
  result?: Record<string, unknown>
): Promise<void> {
  await BackgroundJobModel.updateOne(
    { _id: jobId, leaseOwner: workerId },
    {
      $set: {
        status: "COMPLETED",
        completedAt: new Date(),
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
          lastError: "Worker lease expired — recovered by stale-job monitor",
          nextRunAt,
          leaseOwner: undefined,
          leaseExpiresAt: undefined,
        },
        $push: {
          errorHistory: {
            attempt: job.attempts,
            message: "Worker lease expired before completion",
            at: now,
          },
        },
      }
    );

    if (res.modifiedCount > 0) {
      recovered += 1;
    }
  }

  if (recovered > 0) {
    logger.warn({ recovered }, "Recovered stale background jobs with expired leases");
  }
  return recovered;
}

export async function manualRetryJob(jobId: string): Promise<IBackgroundJob | null> {
  return BackgroundJobModel.findOneAndUpdate(
    { _id: jobId, status: { $in: ["FAILED", "DEAD_LETTER"] } },
    {
      $set: {
        status: "PENDING",
        attempts: 0,
        nextRunAt: new Date(),
        leaseOwner: undefined,
        leaseExpiresAt: undefined,
        lastError: undefined,
      },
    },
    { returnDocument: "after" }
  );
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
  const counts = await BackgroundJobModel.aggregate<{ _id: string; count: number }>([
    { $group: { _id: "$status", count: { $sum: 1 } } },
  ]);

  const map: Record<string, number> = {
    PENDING: 0,
    RUNNING: 0,
    COMPLETED: 0,
    FAILED: 0,
    DEAD_LETTER: 0,
    CANCELLED: 0,
  };
  for (const row of counts) {
    map[row._id] = row.count;
  }
  return map;
}

