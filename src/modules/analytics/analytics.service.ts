import { connectDatabase } from "@/lib/database/connection";
import {
  ActivityLogModel,
  AIReviewModel,
  AIUsageModel,
  BackgroundJobModel,
  ConflictReportModel,
  DeveloperModel,
  EmailNotificationModel,
  GitHubInstallationModel,
  MergeRecordModel,
  OrganizationModel,
  PullRequestModel,
  RepositoryModel,
  SecurityFindingModel,
  SystemSettingsModel,
} from "@/models";
import { getEnv, getIntegrationReadiness } from "@/config/env";
import { getQueueHealthSummary } from "@/lib/queue/job-queue";
import { getInstallationRateLimit, isGitHubAppConfiguredAsync } from "@/lib/github/app";
import { buildTenantQuery } from "@/lib/auth/rbac";
import type { SessionUser } from "@/types";

export async function getDashboardOverview(user: SessionUser, organizationId?: string | null) {
  await connectDatabase();
  const tenantFilter = buildTenantQuery(user, organizationId);
  const orgQuery =
    user.role === "SUPER_ADMIN"
      ? organizationId
        ? { _id: organizationId }
        : {}
      : { _id: { $in: user.organizationIds } };

  const [
    connectedOrganizations,
    totalRepositories,
    activeRepositories,
    openPullRequests,
    pendingReviews,
    conflictedPullRequests,
    mergedPullRequests,
    autoMergedPullRequests,
    failedCiChecks,
    openSecurityFindings,
    activeDevelopers,
    aiReviewsCount,
    aiTokenAgg,
    emailStats,
    queueHealth,
    recentActivities,
    urgentConflicts,
    urgentSecurity,
    settings,
    firstActiveInstallation,
    recentFunctionErrors,
  ] = await Promise.all([
    OrganizationModel.countDocuments({ ...orgQuery, status: "ACTIVE" }),
    RepositoryModel.countDocuments(tenantFilter),
    RepositoryModel.countDocuments({ ...tenantFilter, authorized: true, archived: false }),
    PullRequestModel.countDocuments({ ...tenantFilter, state: "open" }),
    PullRequestModel.countDocuments({ ...tenantFilter, state: "open", reviewStatus: "PENDING" }),
    PullRequestModel.countDocuments({
      ...tenantFilter,
      state: "open",
      conflictState: { $in: ["CONFLICT_DETECTED", "RESOLUTION_REQUIRED"] },
    }),
    PullRequestModel.countDocuments({ ...tenantFilter, state: "merged" }),
    PullRequestModel.countDocuments({ ...tenantFilter, state: "merged", mergedByBot: true }),
    PullRequestModel.countDocuments({ ...tenantFilter, state: "open", ciStatus: "FAILED" }),
    SecurityFindingModel.countDocuments({ ...tenantFilter, remediationStatus: "OPEN" }),
    DeveloperModel.countDocuments(tenantFilter),
    AIReviewModel.countDocuments({ ...tenantFilter, status: "COMPLETED" }),
    AIUsageModel.aggregate<{ totalTokens: number; totalCost: number }>([
      { $match: tenantFilter },
      {
        $group: {
          _id: null,
          totalTokens: { $sum: "$totalTokens" },
          totalCost: { $sum: "$estimatedCostUsd" },
        },
      },
    ]),
    EmailNotificationModel.aggregate<{ _id: string; count: number }>([
      { $match: tenantFilter },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    getQueueHealthSummary(),
    ActivityLogModel.find(tenantFilter).sort({ createdAt: -1 }).limit(12).lean(),
    PullRequestModel.find({
      ...tenantFilter,
      state: "open",
      conflictState: { $in: ["CONFLICT_DETECTED", "RESOLUTION_REQUIRED"] },
    })
      .sort({ updatedAt: -1 })
      .limit(5)
      .populate("repositoryId", "name fullName")
      .lean(),
    SecurityFindingModel.find({
      ...tenantFilter,
      remediationStatus: "OPEN",
      severity: { $in: ["CRITICAL", "HIGH"] },
    })
      .sort({ createdAt: -1 })
      .limit(5)
      .populate("repositoryId", "name fullName")
      .lean(),
    SystemSettingsModel.findOne({ key: "global" }).lean(),
    GitHubInstallationModel.findOne({ ...tenantFilter, status: "ACTIVE" }).lean(),
    BackgroundJobModel.find({
      ...tenantFilter,
      status: { $in: ["FAILED", "DEAD_LETTER"] },
    })
      .sort({ updatedAt: -1 })
      .limit(5)
      .select({ type: 1, status: 1, lastError: 1, attempts: 1, updatedAt: 1, queueTopic: 1 })
      .lean(),
  ]);

  const env = getEnv();
  const integrationStatus = getIntegrationReadiness();

  let githubRateLimit: { limit: number; remaining: number; resetAt: string } | null = null;
  if (firstActiveInstallation && (await isGitHubAppConfiguredAsync())) {
    githubRateLimit = await getInstallationRateLimit(firstActiveInstallation.installationId);
  }

  const emailSummary: Record<string, number> = {
    SENT: 0,
    FAILED: 0,
    UNAVAILABLE: 0,
    PENDING: 0,
  };
  for (const row of emailStats) {
    emailSummary[row._id] = row.count;
  }

  return {
    kpis: {
      connectedOrganizations,
      totalRepositories,
      activeRepositories,
      openPullRequests,
      pendingReviews,
      conflictedPullRequests,
      mergedPullRequests,
      autoMergedPullRequests,
      failedCiChecks,
      openSecurityFindings,
      activeDevelopers,
      aiReviewsCount,
      aiTokensUsed: aiTokenAgg[0]?.totalTokens ?? 0,
      aiEstimatedCostUsd: Number((aiTokenAgg[0]?.totalCost ?? 0).toFixed(4)),
    },
    emailStats: emailSummary,
    queueHealth,
    githubRateLimit,
    systemStatus: {
      emergencyKillSwitch: settings?.emergencyKillSwitch ?? false,
      globalAutomationEnabled: settings?.globalAutomationEnabled ?? true,
      jobProcessor: env.JOB_PROCESSOR,
      queueConnected: true,
      vercelEnv: env.VERCEL_ENV || "local",
      lastWebhookProcessedAt: settings?.lastWebhookProcessedAt ?? null,
      lastReconciliationAt: settings?.lastReconciliationAt ?? null,
      avgProcessingMs: queueHealth.AVG_DURATION_MS ?? 0,
      totalRetries: queueHealth.TOTAL_RETRIES ?? 0,
      unpublishedOutbox: queueHealth.UNPUBLISHED_OUTBOX ?? 0,
      workerHeartbeatAt: settings?.workerHeartbeatAt ?? null,
      workerAlive:
        env.JOB_PROCESSOR === "github-actions" || env.JOB_PROCESSOR === "vercel"
          ? true
          : settings?.workerHeartbeatAt
            ? Date.now() - new Date(settings.workerHeartbeatAt).getTime() < 90_000
            : false,
      integrations: integrationStatus,
      recentFunctionErrors,
    },
    recentActivities,
    urgentIssues: {
      conflicts: urgentConflicts,
      security: urgentSecurity,
    },
  };
}

export async function getAnalyticsSeries(
  user: SessionUser,
  options: { organizationId?: string | null; days?: number } = {}
) {
  await connectDatabase();
  const days = Math.min(365, Math.max(7, options.days ?? 30));
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const tenantFilter = buildTenantQuery(user, options.organizationId);
  const dateFilter = { ...tenantFilter, createdAt: { $gte: since } };

  const [
    dailyPrActivity,
    weeklyMerges,
    monthlyConflicts,
    processingTimeSeries,
    repoActivity,
    aiTokenUsage,
    developerActivity,
  ] = await Promise.all([
    PullRequestModel.aggregate([
      { $match: dateFilter },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } },
          opened: { $sum: 1 },
          merged: { $sum: { $cond: [{ $eq: ["$state", "merged"] }, 1, 0] } },
          conflicted: {
            $sum: {
              $cond: [
                { $in: ["$conflictState", ["CONFLICT_DETECTED", "RESOLUTION_REQUIRED"]] },
                1,
                0,
              ],
            },
          },
        },
      },
      { $sort: { _id: 1 } },
      { $project: { date: "$_id", opened: 1, merged: 1, conflicted: 1, _id: 0 } },
    ]),
    MergeRecordModel.aggregate([
      { $match: dateFilter },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-W%V", date: "$createdAt" } },
          total: { $sum: 1 },
          succeeded: { $sum: { $cond: [{ $eq: ["$status", "SUCCESS"] }, 1, 0] } },
        },
      },
      { $sort: { _id: 1 } },
      {
        $project: {
          week: "$_id",
          total: 1,
          succeeded: 1,
          successRate: {
            $cond: [
              { $gt: ["$total", 0] },
              { $round: [{ $multiply: [{ $divide: ["$succeeded", "$total"] }, 100] }, 1] },
              0,
            ],
          },
          _id: 0,
        },
      },
    ]),
    ConflictReportModel.aggregate([
      {
        $match: {
          ...tenantFilter,
          state: { $in: ["CONFLICT_DETECTED", "RESOLUTION_REQUIRED"] },
        },
      },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
          conflicts: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
      { $limit: 12 },
      { $project: { month: "$_id", conflicts: 1, _id: 0 } },
    ]),
    PullRequestModel.aggregate([
      { $match: { ...dateFilter, processingDurationMs: { $gt: 0 } } },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } },
          avgMs: { $avg: "$processingDurationMs" },
        },
      },
      { $sort: { _id: 1 } },
      { $project: { date: "$_id", avgMs: { $round: ["$avgMs", 0] }, _id: 0 } },
    ]),
    PullRequestModel.aggregate([
      { $match: dateFilter },
      {
        $group: {
          _id: "$repositoryId",
          prs: { $sum: 1 },
          merged: { $sum: { $cond: [{ $eq: ["$state", "merged"] }, 1, 0] } },
        },
      },
      { $sort: { prs: -1 } },
      { $limit: 10 },
      {
        $lookup: {
          from: "repositories",
          localField: "_id",
          foreignField: "_id",
          as: "repo",
        },
      },
      {
        $project: {
          name: { $ifNull: [{ $arrayElemAt: ["$repo.name", 0] }, "Unknown"] },
          prs: 1,
          merged: 1,
          _id: 0,
        },
      },
    ]),
    AIUsageModel.aggregate([
      { $match: dateFilter },
      {
        $group: {
          _id: "$dateBucket",
          tokens: { $sum: "$totalTokens" },
          costUsd: { $sum: "$estimatedCostUsd" },
        },
      },
      { $sort: { _id: 1 } },
      {
        $project: {
          date: "$_id",
          tokens: 1,
          costUsd: { $round: ["$costUsd", 4] },
          _id: 0,
        },
      },
    ]),
    PullRequestModel.aggregate([
      { $match: dateFilter },
      {
        $group: {
          _id: "$authorUsername",
          prs: { $sum: 1 },
          merged: { $sum: { $cond: [{ $eq: ["$state", "merged"] }, 1, 0] } },
        },
      },
      { $sort: { prs: -1 } },
      { $limit: 10 },
      { $project: { developer: "$_id", prs: 1, merged: 1, _id: 0 } },
    ]),
  ]);

  return {
    dailyPrActivity,
    weeklyMerges,
    monthlyConflicts,
    processingTimeSeries,
    repoActivity,
    aiTokenUsage,
    developerActivity,
  };
}

