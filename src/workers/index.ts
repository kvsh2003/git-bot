import { loadProjectEnv } from "@/config/load-env";
loadProjectEnv();

import crypto from "crypto";
import os from "os";
import { connectDatabase, disconnectDatabase } from "@/lib/database/connection";
import {
  acquireNextJob,
  completeJob,
  enqueueJob,
  failJob,
  recoverStaleJobs,
  renewJobLease,
} from "@/lib/queue/job-queue";
import { SystemSettingsModel, type IBackgroundJob } from "@/models";
import { getEnv } from "@/config/env";
import { logger } from "@/lib/logger";
import {
  handlePullRequestAnalysisJob,
  handleWebhookProcessingJob,
} from "./pull-request.worker";
import { handleConflictDetectionJob } from "./conflict.worker";
import { handleAIReviewJob } from "./ai-review.worker";
import { handleAutoMergeJob, handlePolicyEvaluationJob } from "./merge.worker";
import { handleEmailNotificationJob } from "./email.worker";
import {
  handlePeriodicReconciliationJob,
  handleRepositorySyncJob,
} from "./reconciliation.worker";

const WORKER_ID = `${os.hostname()}-${process.pid}-${crypto.randomBytes(3).toString("hex")}`;

async function dispatchJob(job: IBackgroundJob): Promise<Record<string, unknown>> {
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

async function executeJobWithLease(job: IBackgroundJob): Promise<void> {
  const jobId = job._id.toString();
  const jobLogger = logger.child({
    workerId: WORKER_ID,
    jobId,
    jobType: job.type,
    attempt: job.attempts,
  });

  // Periodic lease renewal heartbeat while job is running
  const heartbeatInterval = setInterval(() => {
    renewJobLease(jobId, WORKER_ID).catch((err) => {
      jobLogger.warn({ err: String(err) }, "Failed to renew job lease");
    });
  }, 30_000);

  const timeoutMs = job.timeoutMs || 120_000;
  let timer: NodeJS.Timeout | undefined;

  try {
    jobLogger.info("Starting background job");

    const result = await Promise.race([
      dispatchJob(job),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Job execution exceeded timeout of ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);

    await completeJob(jobId, WORKER_ID, result);
    jobLogger.info({ result }, "Completed background job");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const nextStatus = await failJob(job, WORKER_ID, message, true);
    jobLogger.error({ err: message, nextStatus }, "Background job failed");
  } finally {
    clearInterval(heartbeatInterval);
    if (timer) clearTimeout(timer);
  }
}

async function runWorker() {
  const env = getEnv();
  await connectDatabase();

  let shuttingDown = false;
  let activeCount = 0;

  logger.info(
    {
      workerId: WORKER_ID,
      concurrency: env.WORKER_CONCURRENCY,
      leaseSeconds: env.JOB_LEASE_SECONDS,
    },
    "Kaishi AI DevOps durable MongoDB worker started"
  );

  // Worker heartbeat & stale job recovery loop
  const maintenanceTimer = setInterval(async () => {
    try {
      await SystemSettingsModel.findOneAndUpdate(
        { key: "global" },
        {
          $set: {
            workerHeartbeatAt: new Date(),
            workerInstanceId: WORKER_ID,
          },
        },
        { upsert: true }
      );
      await recoverStaleJobs();
    } catch (err) {
      logger.error({ err: String(err) }, "Worker maintenance cycle failed");
    }
  }, 30_000);

  // Periodic reconciliation scheduler
  const reconciliationTimer = setInterval(async () => {
    try {
      const bucket = Math.floor(Date.now() / (env.RECONCILIATION_INTERVAL_SECONDS * 1000));
      await enqueueJob({
        type: "PERIODIC_RECONCILIATION",
        idempotencyKey: `reconcile:${bucket}`,
        priority: 20,
        payload: { triggeredBy: WORKER_ID },
      });
    } catch (err) {
      logger.error({ err: String(err) }, "Failed to schedule periodic reconciliation");
    }
  }, env.RECONCILIATION_INTERVAL_SECONDS * 1000);

  const pollOnce = async () => {
    if (shuttingDown) return;
    while (!shuttingDown && activeCount < env.WORKER_CONCURRENCY) {
      const job = await acquireNextJob(WORKER_ID);
      if (!job) break;
      activeCount += 1;
      executeJobWithLease(job).finally(() => {
        activeCount -= 1;
      });
    }
  };

  // Initial heartbeat
  await SystemSettingsModel.findOneAndUpdate(
    { key: "global" },
    { $set: { workerHeartbeatAt: new Date(), workerInstanceId: WORKER_ID } },
    { upsert: true }
  ).catch(() => {});

  const pollTimer = setInterval(() => {
    pollOnce().catch((err) => {
      logger.error({ err: String(err) }, "Worker polling error");
    });
  }, 1500);

  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal, activeCount }, "Graceful worker shutdown initiated");
    clearInterval(pollTimer);
    clearInterval(maintenanceTimer);
    clearInterval(reconciliationTimer);

    const deadline = Date.now() + 25_000;
    while (activeCount > 0 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 300));
    }

    await disconnectDatabase();
    logger.info("Worker shut down cleanly");
    process.exit(0);
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

// Execute when run directly as standalone worker process
runWorker().catch((err) => {
  logger.fatal({ err: err instanceof Error ? err.message : String(err) }, "Worker crashed on startup");
  process.exit(1);
});
