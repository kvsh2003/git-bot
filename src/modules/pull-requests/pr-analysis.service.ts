import { connectDatabase } from "@/lib/database/connection";
import { getInstallationOctokit } from "@/lib/github/app";
import {
  AIReviewModel,
  ConflictReportModel,
  DeveloperModel,
  PullRequestModel,
  RepositoryModel,
  type IPullRequest,
  type IPRCheckSummary,
} from "@/models";
import { enqueueJob } from "@/lib/queue/job-queue";
import { recordActivityLog } from "@/modules/audit/audit.service";
import { CHECK_RUN_NAME } from "@/constants";
import { logger } from "@/lib/logger";

export async function analyzePullRequest(input: {
  githubRepoId: number;
  installationId: number;
  prNumber: number;
  action?: string;
}): Promise<IPullRequest | null> {
  await connectDatabase();
  const startedAt = Date.now();

  const repo = await RepositoryModel.findOne({
    githubRepoId: input.githubRepoId,
    authorized: true,
  });

  if (!repo) {
    logger.warn(
      { githubRepoId: input.githubRepoId, prNumber: input.prNumber },
      "Skipping PR analysis for unauthorized or unknown repository"
    );
    return null;
  }

  const octokit = await getInstallationOctokit(repo.installationId || input.installationId);
  const [owner, repoName] = repo.fullName.split("/");

  const [prRes, filesRes, reviewsRes, checkRunsRes, statusRes] = await Promise.all([
    octokit.pulls.get({ owner, repo: repoName, pull_number: input.prNumber }),
    octokit.pulls.listFiles({
      owner,
      repo: repoName,
      pull_number: input.prNumber,
      per_page: 100,
    }),
    octokit.pulls.listReviews({
      owner,
      repo: repoName,
      pull_number: input.prNumber,
      per_page: 100,
    }),
    octokit.checks
      .listForRef({ owner, repo: repoName, ref: "HEAD", per_page: 100 })
      .catch(() => null),
    null,
  ]);

  const ghPr = prRes.data;
  const headSha = ghPr.head.sha;
  const baseSha = ghPr.base.sha;

  // Fetch exact checks & commit statuses for headSha
  const [headCheckRuns, headCombinedStatus] = await Promise.all([
    octokit.checks
      .listForRef({ owner, repo: repoName, ref: headSha, per_page: 100 })
      .catch(() => checkRunsRes),
    octokit.repos
      .getCombinedStatusForRef({ owner, repo: repoName, ref: headSha })
      .catch(() => statusRes),
  ]);

  const checks: IPRCheckSummary[] = [];
  if (headCheckRuns?.data?.check_runs) {
    for (const cr of headCheckRuns.data.check_runs) {
      if (cr.name === CHECK_RUN_NAME) continue; // Do not evaluate our own check run as an external CI check
      checks.push({
        name: cr.name,
        status: cr.status,
        conclusion: cr.conclusion,
        detailsUrl: cr.details_url || cr.html_url || undefined,
        source: "check_run",
        completedAt: cr.completed_at ? new Date(cr.completed_at) : undefined,
      });
    }
  }

  if (headCombinedStatus?.data?.statuses) {
    for (const st of headCombinedStatus.data.statuses) {
      checks.push({
        name: st.context,
        status: st.state === "pending" ? "in_progress" : "completed",
        conclusion:
          st.state === "success"
            ? "success"
            : st.state === "pending"
              ? null
              : "failure",
        detailsUrl: st.target_url || undefined,
        source: "commit_status",
        completedAt: st.updated_at ? new Date(st.updated_at) : undefined,
      });
    }
  }

  // Compute latest human review state per reviewer (excluding bots)
  const latestReviewByUser = new Map<string, string>();
  for (const r of reviewsRes.data) {
    const login = r.user?.login;
    if (!login || r.user?.type === "Bot") continue;
    if (r.state === "APPROVED" || r.state === "CHANGES_REQUESTED" || r.state === "DISMISSED") {
      latestReviewByUser.set(login, r.state);
    }
  }
  let approvalsCount = 0;
  let changesRequestedCount = 0;
  for (const state of latestReviewByUser.values()) {
    if (state === "APPROVED") approvalsCount += 1;
    if (state === "CHANGES_REQUESTED") changesRequestedCount += 1;
  }

  const reviewStatus: IPullRequest["reviewStatus"] =
    changesRequestedCount > 0
      ? "CHANGES_REQUESTED"
      : approvalsCount > 0
        ? "APPROVED"
        : "PENDING";

  const ciStatus = computeCiStatus(checks, repo.requiredChecks);

  const existing = await PullRequestModel.findOne({
    githubRepoId: repo.githubRepoId,
    prNumber: ghPr.number,
  });

  const shaChanged =
    Boolean(existing) && (existing!.headSha !== headSha || existing!.baseSha !== baseSha);

  const prState: IPullRequest["state"] = ghPr.merged
    ? "merged"
    : ghPr.state === "closed"
      ? "closed"
      : "open";

  const prDoc = await PullRequestModel.findOneAndUpdate(
    { githubRepoId: repo.githubRepoId, prNumber: ghPr.number },
    {
      $set: {
        organizationId: repo.organizationId,
        repositoryId: repo._id,
        installationId: repo.installationId,
        githubPrId: ghPr.id,
        title: ghPr.title,
        body: ghPr.body || "",
        state: prState,
        draft: Boolean(ghPr.draft),
        htmlUrl: ghPr.html_url,
        authorUsername: ghPr.user?.login || "unknown",
        authorGithubUserId: String(ghPr.user?.id || "0"),
        authorAvatarUrl: ghPr.user?.avatar_url,
        sourceBranch: ghPr.head.ref,
        destinationBranch: ghPr.base.ref,
        headSha,
        baseSha,
        commitCount: ghPr.commits || 0,
        additions: ghPr.additions || 0,
        deletions: ghPr.deletions || 0,
        changedFilesCount: ghPr.changed_files || filesRes.data.length,
        changedFiles: filesRes.data.map((f) => ({
          filename: f.filename,
          status: f.status,
          additions: f.additions,
          deletions: f.deletions,
          changes: f.changes,
        })),
        mergeable: ghPr.mergeable ?? null,
        mergeableState: ghPr.mergeable_state || "unknown",
        ciStatus,
        checks,
        approvalsCount,
        changesRequestedCount,
        reviewStatus,
        ...(shaChanged ? { aiReviewStatus: "STALE" as const } : {}),
        ...(ghPr.merged_at ? { mergedAt: new Date(ghPr.merged_at) } : {}),
        ...(ghPr.merge_commit_sha ? { mergeCommitSha: ghPr.merge_commit_sha } : {}),
        githubCreatedAt: new Date(ghPr.created_at),
        githubUpdatedAt: new Date(ghPr.updated_at),
        processingDurationMs: Date.now() - startedAt,
      },
    },
    { upsert: true, returnDocument: "after" }
  );

  // Mark prior reviews and conflict reports stale when commit identity changes
  if (shaChanged) {
    await Promise.all([
      AIReviewModel.updateMany(
        { pullRequestId: prDoc._id, headSha: { $ne: headSha } },
        { $set: { isStale: true, status: "STALE" } }
      ),
      ConflictReportModel.updateMany(
        { pullRequestId: prDoc._id, $or: [{ headSha: { $ne: headSha } }, { baseSha: { $ne: baseSha } }] },
        { $set: { isStale: true } }
      ),
    ]);
  }

  // Upsert developer record (without guessing or scraping private emails)
  if (ghPr.user?.login) {
    await DeveloperModel.findOneAndUpdate(
      { organizationId: repo.organizationId, githubUsername: ghPr.user.login },
      {
        $setOnInsert: {
          name: ghPr.user.login,
          githubUserId: String(ghPr.user.id),
          avatarUrl: ghPr.user.avatar_url,
          emailVerified: false,
          emailSource: "UNAVAILABLE",
        },
        $addToSet: { repositoryIds: repo._id },
        $set: { "stats.lastPrAt": new Date() },
      },
      { upsert: true }
    );
  }

  // Update repository counters
  const [openPrCount, activeConflictCount] = await Promise.all([
    PullRequestModel.countDocuments({ repositoryId: repo._id, state: "open" }),
    PullRequestModel.countDocuments({
      repositoryId: repo._id,
      state: "open",
      conflictState: { $in: ["CONFLICT_DETECTED", "RESOLUTION_REQUIRED"] },
    }),
  ]);

  await RepositoryModel.updateOne(
    { _id: repo._id },
    { $set: { openPrCount, activeConflictCount, lastActivityAt: new Date() } }
  );

  await recordActivityLog({
    organizationId: repo.organizationId,
    repositoryId: repo._id,
    pullRequestId: prDoc._id,
    category: "PULL_REQUEST",
    severity: "INFO",
    title: `PR #${prDoc.prNumber} ${input.action || "updated"}`,
    description: `${repo.fullName}#${prDoc.prNumber} (${prDoc.sourceBranch} -> ${prDoc.destinationBranch}) synced at ${headSha.slice(0, 7)}.`,
  });

  // For open PRs, enqueue downstream deterministic conflict detection, AI review, and policy evaluation
  if (prState === "open") {
    await enqueueJob({
      type: "CONFLICT_DETECTION",
      idempotencyKey: `conflict:${repo.githubRepoId}:${prDoc.prNumber}:${headSha}:${baseSha}`,
      lockKey: `pr:${repo.githubRepoId}:${prDoc.prNumber}`,
      priority: 80,
      organizationId: repo.organizationId,
      repositoryId: repo._id,
      pullRequestId: prDoc._id,
      payload: {
        pullRequestId: prDoc._id.toString(),
        headSha,
        baseSha,
        attemptNumber: 1,
      },
    });

    if (
      repo.automationMode === "AI_REVIEW_MANUAL_MERGE" ||
      repo.automationMode === "AUTOMATIC_MERGE"
    ) {
      await enqueueJob({
        type: "AI_CODE_REVIEW",
        idempotencyKey: `ai-review:${repo.githubRepoId}:${prDoc.prNumber}:${headSha}:${baseSha}`,
        lockKey: `pr:${repo.githubRepoId}:${prDoc.prNumber}`,
        priority: 65,
        organizationId: repo.organizationId,
        repositoryId: repo._id,
        pullRequestId: prDoc._id,
        payload: {
          pullRequestId: prDoc._id.toString(),
          headSha,
          baseSha,
        },
      });
    }

    await enqueueJob({
      type: "POLICY_EVALUATION",
      idempotencyKey: `policy:${repo.githubRepoId}:${prDoc.prNumber}:${headSha}:${baseSha}:${Date.now()}`,
      lockKey: `pr:${repo.githubRepoId}:${prDoc.prNumber}`,
      priority: 50,
      organizationId: repo.organizationId,
      repositoryId: repo._id,
      pullRequestId: prDoc._id,
      delayMs: 3000,
      payload: {
        pullRequestId: prDoc._id.toString(),
        headSha,
        baseSha,
      },
    });
  }

  return prDoc;
}

export function computeCiStatus(
  checks: IPRCheckSummary[],
  requiredChecks: string[] = []
): "PASSED" | "FAILED" | "PENDING" | "NOT_CONFIGURED" | "UNKNOWN" {
  if (checks.length === 0) {
    return requiredChecks.length > 0 ? "UNKNOWN" : "NOT_CONFIGURED";
  }

  const targetChecks =
    requiredChecks.length > 0
      ? requiredChecks.map((reqName) => {
          const found = checks.find((c) => c.name === reqName);
          return found || { name: reqName, status: "missing", conclusion: null, source: "check_run" as const };
        })
      : checks;

  let hasPendingOrMissing = false;

  for (const check of targetChecks) {
    if (check.status === "missing") {
      return "UNKNOWN";
    }
    if (check.status !== "completed") {
      hasPendingOrMissing = true;
      continue;
    }
    const failingConclusions = new Set([
      "failure",
      "timed_out",
      "cancelled",
      "action_required",
      "startup_failure",
    ]);
    if (check.conclusion && failingConclusions.has(check.conclusion)) {
      return "FAILED";
    }
    if (check.conclusion !== "success" && check.conclusion !== "neutral") {
      // Never treat skipped/unknown mandatory checks as passed
      if (requiredChecks.includes(check.name)) {
        return "FAILED";
      }
    }
  }

  return hasPendingOrMissing ? "PENDING" : "PASSED";
}

