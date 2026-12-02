import { handleCallback, type MessageMetadata } from "@vercel/queue";
import { connectDatabase } from "@/lib/database/connection";
import { getEnv, isPreviewDeploymentBlocked } from "@/config/env";
import {
  BackgroundJobModel,
  PullRequestModel,
  RepositoryModel,
  type IBackgroundJob,
} from "@/models";
import { completeJob, failJob } from "@/lib/queue/job-queue";
import {
  queueEnvelopeSchema,
  type QueueMessageEnvelope,
} from "@/lib/queue/vercel-queue";
import { logger } from "@/lib/logger";
import {
  handlePullRequestAnalysisJob,
  handleWebhookProcessingJob,
} from "@/workers/pull-request.worker";
import { handleConflictDetectionJob } from "@/workers/conflict.worker";
import { handleAIReviewJob } from "@/workers/ai-review.worker";
import { handleAutoMergeJob, handlePolicyEvaluationJob } from "@/workers/merge.worker";
import { handleEmailNotificationJob } from "@/workers/email.worker";
import {
  handlePeriodicReconciliationJob,
  handleRepositorySyncJob,
} from "@/workers/reconciliation.worker";

/**
 * Reusable job dispatcher shared by Vercel Queue serverless consumers
 * and the optional local development worker.
 */
export async function dispatchJobByType(
  job: IBackgroundJob
): Promise<Record<string, unknown>> {
  switch (job.type) {
    case "WEBHOOK_PROCESSING":
      return handleWebhookProcessingJob(job);
    case "REPOSITORY_SYNC":
      return handleRepositorySyncJob(job);
    case "PULL_REQUEST_ANALYSIS":
    case "CI_STATUS_CHECK":
      return handlePullRequestAnalysisJob(job);
    case "CONFLICT_DETECTION":
      return handleConflictDetectionJob(job);
    case "AI_CODE_REVIEW":
      return handleAIReviewJob(job);
    case "POLICY_EVALUATION":
      return handlePolicyEvaluationJob(job);
    case "AUTO_MERGE":
      return handleAutoMergeJob(job);
    case "EMAIL_NOTIFICATION":
      return handleEmailNotificationJob(job);
    case "PERIODIC_RECONCILIATION":
      return handlePeriodicReconciliationJob();
    default:
      throw new Error(`Unsupported job type: ${String(job.type)}`);
  }
}

/**
 * Enforces strict tenant isolation inside every serverless queue consumer:
 * never trust an unverified organizationId from message envelopes.
 */
export async function assertJobTenantIntegrity(job: IBackgroundJob): Promise<void> {
  if (!job.organizationId) return;
  const expectedOrgId = job.organizationId.toString();

  if (job.repositoryId) {
    const repo = await RepositoryModel.findById(job.repositoryId, {
      organizationId: 1,
    }).lean();
    if (repo && repo.organizationId.toString() !== expectedOrgId) {
      throw new Error(
        `Tenant isolation violation: repository ${job.repositoryId.toString()} does not belong to organization ${expectedOrgId}`
      );
    }
  }

  if (job.pullRequestId) {
    const pr = await PullRequestModel.findById(job.pullRequestId, {
      organizationId: 1,
    }).lean();
    if (pr && pr.organizationId.toString() !== expectedOrgId) {
      throw new Error(
        `Tenant isolation violation: pull request ${job.pullRequestId.toString()} does not belong to organization ${expectedOrgId}`
      );
    }
  }
}

export class TerminalJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TerminalJobError";
  }
}

export async function executeServerlessQueueMessage(
  rawMessage: unknown,
  metadata: Pick<MessageMetadata, "messageId" | "deliveryCount" | "topicName">
): Promise<{
  status: "COMPLETED" | "SKIPPED_PREVIEW" | "SKIPPED_DUPLICATE" | "SKIPPED_LOCKED";
  jobId?: string;
  durationMs?: number;
}> {
  if (isPreviewDeploymentBlocked()) {
    logger.warn(
      { topic: metadata.topicName, messageId: metadata.messageId },
      "Skipping queue consumer execution in Vercel Preview deployment (ALLOW_PREVIEW_AUTOMATION=false)"
    );
    return { status: "SKIPPED_PREVIEW" };
  }

  const parsed = queueEnvelopeSchema.safeParse(rawMessage);
  if (!parsed.success) {
    throw new TerminalJobError(
      `Invalid queue envelope: ${parsed.error.issues.map((i) => i.message).join("; ")}`
    );
  }

  const envelope: QueueMessageEnvelope = parsed.data;
  const env = getEnv();
  await connectDatabase();

  const existing = await BackgroundJobModel.findById(envelope.jobId);
  if (!existing) {
    throw new TerminalJobError(`BackgroundJob ${envelope.jobId} not found in MongoDB`);
  }

  // Idempotency guard: already terminal -> acknowledge cleanly
  if (existing.status === "COMPLETED" || existing.status === "CANCELLED") {
    return { status: "SKIPPED_DUPLICATE", jobId: existing._id.toString() };
  }

  // Never trust an envelope organizationId that conflicts with the persisted job
  if (
    envelope.organizationId &&
    existing.organizationId &&
    envelope.organizationId !== existing.organizationId.toString()
  ) {
    throw new TerminalJobError(
      `Cross-workspace mismatch between queue message (${envelope.organizationId}) and persisted job (${existing.organizationId.toString()})`
    );
  }

  const now = new Date();
  const leaseOwner = `vercel-fn:${metadata.messageId || Date.now()}`;
  const leaseExpiresAt = new Date(now.getTime() + env.JOB_LEASE_SECONDS * 1000);

  // Per-PR / per-repo serialization lock check
  if (existing.lockKey) {
    const conflictingRunning = await BackgroundJobModel.findOne({
      _id: { $ne: existing._id },
      lockKey: existing.lockKey,
      status: "RUNNING",
      leaseExpiresAt: { $gt: now },
    }).lean();
    if (conflictingRunning) {
      throw new Error(
        `Resource lock '${existing.lockKey}' currently held by job ${conflictingRunning._id.toString()}; retrying shortly`
      );
    }
  }

  // Atomically claim the job lease (only if PENDING or expired RUNNING)
  const claimed = await BackgroundJobModel.findOneAndUpdate(
    {
      _id: existing._id,
      $or: [
        { status: "PENDING" },
        { status: "RUNNING", leaseExpiresAt: { $lt: now } },
      ],
    },
    {
      $set: {
        status: "RUNNING",
        leaseOwner,
        leaseExpiresAt,
        heartbeatAt: now,
        startedAt: now,
        queueMessageId: metadata.messageId,
      },
      $inc: { attempts: 1 },
    },
    { returnDocument: "after" }
  );

  if (!claimed) {
    return { status: "SKIPPED_LOCKED", jobId: existing._id.toString() };
  }

  const startedAt = Date.now();
  // Cap per-job timeout below Vercel's 60s Hobby/Fluid function budget so we record failure cleanly
  const timeoutMs = Math.min(claimed.timeoutMs || 50_000, 50_000);
  let timer: NodeJS.Timeout | undefined;

  try {
    await assertJobTenantIntegrity(claimed);

    const result = await Promise.race([
      dispatchJobByType(claimed),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Serverless job execution exceeded timeout of ${timeoutMs}ms`));
        }, timeoutMs);
        if (typeof timer.unref === "function") timer.unref();
      }),
    ]);

    const durationMs = Date.now() - startedAt;
    await completeJob(claimed._id.toString(), leaseOwner, result, durationMs);
    logger.info(
      {
        jobId: claimed._id.toString(),
        type: claimed.type,
        topic: metadata.topicName,
        deliveryCount: metadata.deliveryCount,
        durationMs,
      },
      "Completed serverless Vercel Queue job"
    );

    return { status: "COMPLETED", jobId: claimed._id.toString(), durationMs };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const isTerminal = err instanceof TerminalJobError;
    const nextStatus = await failJob(claimed, leaseOwner, message, !isTerminal);

    logger.error(
      {
        jobId: claimed._id.toString(),
        type: claimed.type,
        topic: metadata.topicName,
        deliveryCount: metadata.deliveryCount,
        nextStatus,
        err: message,
      },
      "Serverless Vercel Queue job failed"
    );

    if (nextStatus === "DEAD_LETTER" || isTerminal) {
      throw new TerminalJobError(message);
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function createVercelQueueConsumer(options?: {
  visibilityTimeoutSeconds?: number;
  maxDeliveries?: number;
}) {
  const maxDeliveries = options?.maxDeliveries ?? 5;

  return handleCallback<QueueMessageEnvelope>(
    async (message, metadata) => {
      await executeServerlessQueueMessage(message, metadata);
    },
    {
      visibilityTimeoutSeconds: options?.visibilityTimeoutSeconds ?? 300,
      retry: (error, metadata) => {
        if (error instanceof TerminalJobError) {
          return { acknowledge: true };
        }
        if (metadata.deliveryCount >= maxDeliveries) {
          return { acknowledge: true };
        }
        // Bounded exponential backoff: 10s -> 20s -> 40s -> 80s -> capped at 300s
        const delaySeconds = Math.min(300, Math.pow(2, metadata.deliveryCount) * 5);
        return { afterSeconds: delaySeconds };
      },
    }
  );
}

