import { connectDatabase } from "@/lib/database/connection";
import { getEnv } from "@/config/env";
import { getInstallationOctokit, isGitHubAppConfiguredAsync } from "@/lib/github/app";
import {
  BackgroundJobModel,
  EmailNotificationModel,
  PullRequestModel,
  RepositoryModel,
  SystemSettingsModel,
  WebhookEventModel,
} from "@/models";
import {
  enqueueJob,
  recoverStaleJobs,
  republishOutboxJobs,
} from "@/lib/queue/job-queue";
import { syncAllInstallations } from "@/modules/github/sync.service";
import { logger } from "@/lib/logger";

export interface ReconciliationSummary {
  ranAt: string;
  durationMs: number;
  unpublishedWebhooksRecovered: number;
  outboxJobsRepublished: number;
  staleLeasesRecovered: number;
  abandonedJobsDeadLettered: number;
  installationsSynced: number;
  repositoriesSynced: number;
  missedPullRequestsQueued: number;
  unknownMergeabilityRechecked: number;
  missedNotificationsRecovered: number;
  expiredWebhooksPruned: number;
  expiredJobsPruned: number;
  errors: string[];
}

export async function runReconciliationCycle(options?: {
  maxReposToScan?: number;
}): Promise<ReconciliationSummary> {
  const startedAt = Date.now();
  await connectDatabase();
  const env = getEnv();
  const maxReposToScan = options?.maxReposToScan ?? 15;
  const errors: string[] = [];

  let unpublishedWebhooksRecovered = 0;
  let outboxJobsRepublished = 0;
  let staleLeasesRecovered = 0;
  let abandonedJobsDeadLettered = 0;
  let installationsSynced = 0;
  let repositoriesSynced = 0;
  let missedPullRequestsQueued = 0;
  let unknownMergeabilityRechecked = 0;
  let missedNotificationsRecovered = 0;
  let expiredWebhooksPruned = 0;
  let expiredJobsPruned = 0;

  // 1. Recover persisted webhook events that were never published to the queue
  try {
    const unpublishedEvents = await WebhookEventModel.find({
      status: { $in: ["RECEIVED", "QUEUED"] },
      publishedToQueue: { $ne: true },
      eventType: { $ne: "ping" },
    })
      .sort({ createdAt: 1 })
      .limit(50);

    for (const evt of unpublishedEvents) {
      try {
        const res = await enqueueJob({
          type: "WEBHOOK_PROCESSING",
          idempotencyKey: `webhook:${evt.deliveryId}`,
          priority: evt.eventType === "pull_request" ? 80 : 60,
          organizationId: evt.organizationId,
          payload: {
            deliveryId: evt.deliveryId,
            eventType: evt.eventType,
            action: evt.action,
            installationId: evt.installationId,
            githubRepoId: evt.githubRepoId,
          },
        });
        if (res.publishedToQueue) {
          await WebhookEventModel.updateOne(
            { _id: evt._id },
            {
              $set: {
                publishedToQueue: true,
                publishedAt: new Date(),
                queueMessageId: res.queueMessageId,
              },
            }
          );
          unpublishedWebhooksRecovered += 1;
        }
      } catch (err) {
        errors.push(
          `webhook:${evt.deliveryId}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  } catch (err) {
    errors.push(`unpublished_webhooks: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 2. Republish pending MongoDB outbox jobs to Vercel Queues
  try {
    const outboxRes = await republishOutboxJobs(50);
    outboxJobsRepublished = outboxRes.published;
  } catch (err) {
    errors.push(`outbox_republish: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 3. Recover expired job leases
  try {
    staleLeasesRecovered = await recoverStaleJobs();
  } catch (err) {
    errors.push(`stale_leases: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 4. Identify abandoned jobs exceeding maxAttempts and transition to DEAD_LETTER
  try {
    const abandonedRes = await BackgroundJobModel.updateMany(
      {
        status: { $in: ["PENDING", "FAILED"] },
        $expr: { $gte: ["$attempts", "$maxAttempts"] },
      },
      {
        $set: {
          status: "DEAD_LETTER",
          lastError: "Transitioned to DEAD_LETTER during reconciliation after exhausting maxAttempts",
          completedAt: new Date(),
        },
        $unset: { leaseOwner: "", leaseExpiresAt: "" },
      }
    );
    abandonedJobsDeadLettered = abandonedRes.modifiedCount;
  } catch (err) {
    errors.push(`abandoned_jobs: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 5 & 6. Synchronize authorized repositories & discover missed open Pull Requests
  try {
    const ghConfigured = await isGitHubAppConfiguredAsync();
    if (ghConfigured) {
      const syncResult = await syncAllInstallations();
      installationsSynced = syncResult.installationsSynced;
      repositoriesSynced = syncResult.repositoriesSynced;

      const activeRepos = await RepositoryModel.find({
        authorized: true,
        archived: false,
      })
        .sort({ lastSyncedAt: 1 })
        .limit(maxReposToScan)
        .lean();

      for (const repo of activeRepos) {
        try {
          const octokit = await getInstallationOctokit(repo.installationId);
          const [owner, repoName] = repo.fullName.split("/");
          if (!owner || !repoName) continue;

          const { data: openPrs } = await octokit.pulls.list({
            owner,
            repo: repoName,
            state: "open",
            sort: "updated",
            direction: "desc",
            per_page: 25,
          });

          for (const ghPr of openPrs) {
            const existing = await PullRequestModel.findOne(
              { githubRepoId: repo.githubRepoId, prNumber: ghPr.number },
              { headSha: 1, baseSha: 1, conflictState: 1 }
            ).lean();

            const needsSync =
              !existing ||
              existing.headSha !== ghPr.head.sha ||
              existing.baseSha !== ghPr.base.sha;

            if (needsSync) {
              const enq = await enqueueJob({
                type: "PULL_REQUEST_ANALYSIS",
                idempotencyKey: `reconcile-pr:${repo.githubRepoId}:${ghPr.number}:${ghPr.head.sha}:${ghPr.base.sha}`,
                lockKey: `pr:${repo.githubRepoId}:${ghPr.number}`,
                priority: 65,
                organizationId: repo.organizationId,
                repositoryId: repo._id,
                payload: {
                  githubRepoId: repo.githubRepoId,
                  installationId: repo.installationId,
                  prNumber: ghPr.number,
                  action: "reconcile_discovered",
                },
              });
              if (enq.created) {
                missedPullRequestsQueued += 1;
              }
            }
          }
        } catch (repoErr) {
          errors.push(
            `repo_scan:${repo.fullName}: ${repoErr instanceof Error ? repoErr.message : String(repoErr)}`
          );
        }
      }
    }
  } catch (err) {
    errors.push(`github_sync: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 7. Recheck open PRs with temporarily unknown/unavailable mergeability
  try {
    const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000);
    const stuckPrs = await PullRequestModel.find({
      state: "open",
      conflictState: { $in: ["ANALYSIS_PENDING", "ANALYSIS_UNAVAILABLE"] },
      updatedAt: { $lt: twoMinutesAgo },
    })
      .sort({ updatedAt: 1 })
      .limit(20)
      .lean();

    for (const pr of stuckPrs) {
      const enq = await enqueueJob({
        type: "CONFLICT_DETECTION",
        idempotencyKey: `reconcile-conflict:${pr.githubRepoId}:${pr.prNumber}:${pr.headSha}:${Math.floor(Date.now() / 600_000)}`,
        lockKey: `pr:${pr.githubRepoId}:${pr.prNumber}`,
        priority: 60,
        organizationId: pr.organizationId,
        repositoryId: pr.repositoryId,
        pullRequestId: pr._id,
        payload: {
          pullRequestId: pr._id.toString(),
          attemptNumber: 1,
        },
      });
      if (enq.created) {
        unknownMergeabilityRechecked += 1;
      }
    }
  } catch (err) {
    errors.push(`unknown_mergeability: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 8. Recover missed/failed email notifications that are still retryable
  try {
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
    const missedEmails = await EmailNotificationModel.find({
      status: "FAILED",
      retryCount: { $lt: 3 },
      updatedAt: { $lt: fiveMinutesAgo },
      pullRequestId: { $exists: true },
    })
      .sort({ updatedAt: 1 })
      .limit(20)
      .lean();

    for (const notif of missedEmails) {
      if (!notif.pullRequestId) continue;
      const pr = await PullRequestModel.findById(notif.pullRequestId, {
        headSha: 1,
        state: 1,
      }).lean();
      if (!pr || pr.state !== "open") continue;

      const enq = await enqueueJob({
        type: "EMAIL_NOTIFICATION",
        idempotencyKey: `reconcile-email:${notif._id.toString()}:retry-${notif.retryCount + 1}`,
        organizationId: notif.organizationId,
        repositoryId: notif.repositoryId,
        pullRequestId: notif.pullRequestId,
        priority: 45,
        payload: {
          pullRequestId: notif.pullRequestId.toString(),
          templateType: notif.templateType,
          headSha: pr.headSha,
          manualOverride: true,
        },
      });
      if (enq.created) {
        await EmailNotificationModel.updateOne(
          { _id: notif._id },
          { $inc: { retryCount: 1 } }
        );
        missedNotificationsRecovered += 1;
      }
    }
  } catch (err) {
    errors.push(`missed_notifications: ${err instanceof Error ? err.message : String(err)}`);
  }

  // 9. Remove expired temporary webhook and completed job records
  try {
    const settings = await SystemSettingsModel.findOne({ key: "global" }).lean();
    const retentionDays = Math.max(7, settings?.webhookRetentionDays ?? 30);
    const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);

    const [webhookPrune, jobPrune] = await Promise.all([
      WebhookEventModel.deleteMany({
        status: { $in: ["PROCESSED", "IGNORED"] },
        createdAt: { $lt: cutoff },
      }),
      BackgroundJobModel.deleteMany({
        status: { $in: ["COMPLETED", "CANCELLED"] },
        createdAt: { $lt: cutoff },
      }),
    ]);
    expiredWebhooksPruned = webhookPrune.deletedCount;
    expiredJobsPruned = jobPrune.deletedCount;
  } catch (err) {
    errors.push(`prune_expired: ${err instanceof Error ? err.message : String(err)}`);
  }

  const summary: ReconciliationSummary = {
    ranAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    unpublishedWebhooksRecovered,
    outboxJobsRepublished,
    staleLeasesRecovered,
    abandonedJobsDeadLettered,
    installationsSynced,
    repositoriesSynced,
    missedPullRequestsQueued,
    unknownMergeabilityRechecked,
    missedNotificationsRecovered,
    expiredWebhooksPruned,
    expiredJobsPruned,
    errors,
  };

  // 10. Persist reconciliation telemetry
  await SystemSettingsModel.findOneAndUpdate(
    { key: "global" },
    {
      $set: {
        lastReconciliationAt: new Date(summary.ranAt),
        lastReconciliationSummary: summary as unknown as Record<string, unknown>,
      },
    },
    { upsert: true }
  );

  logger.info(
    {
      processor: env.JOB_PROCESSOR,
      ...summary,
      errorCount: errors.length,
    },
    "Completed serverless reconciliation cycle"
  );

  return summary;
}
