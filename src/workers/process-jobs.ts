import os from "os";
import { connectDatabase } from "@/lib/database/connection";
import { getEnv, isPreviewDeploymentBlocked } from "@/config/env";
import {
  acquireNextJob,
  completeJob,
  failJob,
  recoverStaleJobs,
  renewJobLease,
} from "@/lib/queue/job-queue";
import {
  assertJobTenantIntegrity,
  dispatchJobByType,
  TerminalJobError,
} from "@/lib/queue/serverless-runner";
import { PullRequestModel, SystemSettingsModel, type IBackgroundJob } from "@/models";
import { runReconciliationCycle } from "@/modules/reconciliation/reconcile.service";
import { logger } from "@/lib/logger";

export interface BatchWorkerOptions {
  mode?: "once" | "recover";
  maxJobs?: number;
  maxRuntimeSeconds?: number;
  workerId?: string;
}

export interface BatchWorkerResult {
  workerId: string;
  mode: "once" | "recover";
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  estimatedActionsMinutes: number;
  processed: number;
  succeeded: number;
  skippedObsolete: number;
  failed: number;
  deadLettered: number;
  staleRecovered: number;
  stoppedReason: "QUEUE_EMPTY" | "MAX_JOBS_REACHED" | "TIME_BUDGET_REACHED" | "PREVIEW_BLOCKED";
  reconciliationRan: boolean;
}

async function isObsoleteCommitJob(job: IBackgroundJob): Promise<string | null> {
  if (
    !job.pullRequestId ||
    (job.type !== "AI_CODE_REVIEW" &&
      job.type !== "CONFLICT_DETECTION" &&
      job.type !== "POLICY_EVALUATION")
  ) {
    return null;
  }

  const jobHeadSha =
    typeof job.payload?.headSha === "string" ? job.payload.headSha : null;
  if (!jobHeadSha) return null;

  const pr = await PullRequestModel.findById(job.pullRequestId, {
    headSha: 1,
    state: 1,
  }).lean();

  if (!pr) return "Pull Request record no longer exists";
  if (pr.state !== "open") return `Pull Request is no longer open (state=${pr.state})`;
  if (pr.headSha && pr.headSha !== jobHeadSha) {
    return `Commit ${jobHeadSha.slice(0, 7)} superseded by ${pr.headSha.slice(0, 7)}`;
  }
  return null;
}

/**
 * Finite bounded batch processor for GitHub Actions / CLI worker invocations.
 * Acquires pending MongoDB jobs atomically, enforces tenant isolation and
 * commit freshness, and exits cleanly once the queue is empty or budget is reached.
 * Never runs an infinite polling loop.
 */
export async function processJobBatch(
  options: BatchWorkerOptions = {}
): Promise<BatchWorkerResult> {
  const env = getEnv();
  const mode = options.mode ?? "once";
  const maxJobs = Math.max(1, options.maxJobs ?? env.MAX_JOBS_PER_RUN);
  const maxRuntimeSeconds = Math.max(
    30,
    options.maxRuntimeSeconds ?? env.MAX_WORKER_RUNTIME_SECONDS
  );
  const workerId =
    options.workerId ||
    `gh-actions:${process.env.GITHUB_RUN_ID || os.hostname()}:${process.pid}`;

  const startedMs = Date.now();
  const startedAt = new Date(startedMs).toISOString();

  if (isPreviewDeploymentBlocked()) {
    return {
      workerId,
      mode,
      startedAt,
      finishedAt: new Date().toISOString(),
      durationMs: 0,
      estimatedActionsMinutes: 0,
      processed: 0,
      succeeded: 0,
      skippedObsolete: 0,
      failed: 0,
      deadLettered: 0,
      staleRecovered: 0,
      stoppedReason: "PREVIEW_BLOCKED",
      reconciliationRan: false,
    };
  }

  await connectDatabase();

  // Reserve a 15-second graceful shutdown buffer inside the configured runtime budget
  const deadlineMs = startedMs + Math.max(15, maxRuntimeSeconds - 15) * 1000;

  let staleRecovered = 0;
  let reconciliationRan = false;

  if (mode === "recover") {
    const summary = await runReconciliationCycle({ maxReposToScan: 15 });
    staleRecovered = summary.staleLeasesRecovered;
    reconciliationRan = true;
  } else {
    staleRecovered = await recoverStaleJobs();
  }

  let processed = 0;
  let succeeded = 0;
  let skippedObsolete = 0;
  let failed = 0;
  let deadLettered = 0;
  let stoppedReason: BatchWorkerResult["stoppedReason"] = "QUEUE_EMPTY";

  while (processed < maxJobs) {
    if (Date.now() >= deadlineMs) {
      stoppedReason = "TIME_BUDGET_REACHED";
      break;
    }

    const job = await acquireNextJob(workerId);
    if (!job) {
      stoppedReason = "QUEUE_EMPTY";
      break;
    }

    processed += 1;
    const jobStartMs = Date.now();

    // Keep lease fresh if job runs longer than 30s
    const leaseTimer = setInterval(() => {
      void renewJobLease(job._id.toString(), workerId).catch(() => {});
    }, 30_000);
    if (typeof leaseTimer.unref === "function") leaseTimer.unref();

    let timeoutHandle: NodeJS.Timeout | undefined;
    try {
      // Enforce workspace isolation on every single job
      await assertJobTenantIntegrity(job);

      // Skip obsolete review/conflict/policy jobs for superseded commits to save API & runner quota
      const obsoleteReason = await isObsoleteCommitJob(job);
      if (obsoleteReason) {
        const durationMs = Date.now() - jobStartMs;
        await completeJob(
          job._id.toString(),
          workerId,
          { skipped: true, reason: obsoleteReason },
          durationMs
        );
        skippedObsolete += 1;
        succeeded += 1;
        continue;
      }

      const remainingMs = Math.max(10_000, deadlineMs - Date.now());
      const effectiveTimeoutMs = Math.min(job.timeoutMs || 90_000, remainingMs);

      const result = await Promise.race([
        dispatchJobByType(job),
        new Promise<never>((_, reject) => {
          timeoutHandle = setTimeout(() => {
            reject(
              new Error(`Worker job exceeded bounded timeout of ${effectiveTimeoutMs}ms`)
            );
          }, effectiveTimeoutMs);
          if (typeof timeoutHandle.unref === "function") timeoutHandle.unref();
        }),
      ]);

      const durationMs = Date.now() - jobStartMs;
      await completeJob(job._id.toString(), workerId, result, durationMs);
      succeeded += 1;

      logger.info(
        {
          workerId,
          jobId: job._id.toString(),
          type: job.type,
          durationMs,
        },
        "Completed MongoDB job in finite worker batch"
      );
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      const retryable = !(err instanceof TerminalJobError);
      const nextStatus = await failJob(job, workerId, errMsg, retryable);
      failed += 1;
      if (nextStatus === "DEAD_LETTER") {
        deadLettered += 1;
      }

      logger.error(
        {
          workerId,
          jobId: job._id.toString(),
          type: job.type,
          nextStatus,
          err: errMsg,
        },
        "Job execution failed in finite worker batch"
      );
    } finally {
      clearInterval(leaseTimer);
      if (timeoutHandle) clearTimeout(timeoutHandle);
    }

    if (processed >= maxJobs) {
      stoppedReason = "MAX_JOBS_REACHED";
      break;
    }
  }

  const finishedMs = Date.now();
  const durationMs = finishedMs - startedMs;
  const estimatedActionsMinutes = Math.max(1, Math.ceil(durationMs / 60_000));
  const now = new Date(finishedMs);
  const monthBucket = now.toISOString().slice(0, 7);

  const report: BatchWorkerResult = {
    workerId,
    mode,
    startedAt,
    finishedAt: now.toISOString(),
    durationMs,
    estimatedActionsMinutes,
    processed,
    succeeded,
    skippedObsolete,
    failed,
    deadLettered,
    staleRecovered,
    stoppedReason,
    reconciliationRan,
  };

  // Persist internal worker run & estimated Actions minute accounting
  try {
    const existing = await SystemSettingsModel.findOne({ key: "global" }).lean();
    const prevMonth = existing?.githubActionsDispatch?.monthBucket;
    const prevEstimated =
      prevMonth === monthBucket
        ? existing?.githubActionsDispatch?.estimatedMinutesThisMonth || 0
        : 0;

    await SystemSettingsModel.findOneAndUpdate(
      { key: "global" },
      {
        $set: {
          workerHeartbeatAt: now,
          workerInstanceId: workerId,
          "githubActionsDispatch.monthBucket": monthBucket,
          "githubActionsDispatch.estimatedMinutesThisMonth":
            prevEstimated + estimatedActionsMinutes,
          "githubActionsDispatch.lastWorkerCompletedAt": now,
          "githubActionsDispatch.lastWorkerSummary": report as unknown as Record<
            string,
            unknown
          >,
        },
      },
      { upsert: true }
    );
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : String(err) },
      "Failed to persist worker batch summary to SystemSettings"
    );
  }

  return report;
}

