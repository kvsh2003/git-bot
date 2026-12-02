import mongoose from "mongoose";
import { connectDatabase } from "@/lib/database/connection";
import { getEnv, isPreviewDeploymentBlocked, isRunningOnVercel } from "@/config/env";
import {
  AIUsageModel,
  EmailNotificationModel,
  SystemSettingsModel,
} from "@/models";
import { getQueueHealthSummary } from "@/lib/queue/job-queue";
import { parseCentralWorkerRepo } from "@/services/job-dispatch.service";
import { getGitHubAppAsync, getInstallationOctokit } from "@/lib/github/app";

export type UsageSourceTag =
  | "ACTUAL_PROVIDER"
  | "INTERNAL_ESTIMATE"
  | "PROVIDER_DASHBOARD_ONLY";

export interface FreeTierUsageSnapshot {
  generatedAt: string;
  freeTierMode: boolean;
  jobProcessor: "github-actions" | "vercel" | "mongo_worker";
  centralWorkerRepository: string | null;
  anyHardLimitReached: boolean;
  throttledServices: string[];
  githubActions: {
    source: UsageSourceTag;
    actualProviderBilling: {
      available: boolean;
      totalMinutesUsed?: number;
      includedMinutes?: number;
      note: string;
    };
    runsToday: number;
    maxDailyRuns: number;
    runsThisMonth: number;
    estimatedMinutesThisMonth: number;
    monthlyMinutesBudget: number;
    estimatedRemainingMinutes: number;
    dailyBudgetExhausted: boolean;
    monthlyBudgetExhausted: boolean;
    lastDispatchedAt: string | null;
    lastDispatchStatus: string | null;
    lastWorkerCompletedAt: string | null;
  };
  gemini: {
    source: UsageSourceTag;
    model: string;
    requestsToday: number;
    maxDailyRequests: number;
    tokensToday: number;
    dailyTokenLimit: number;
    requestsThisMonth: number;
    tokensThisMonth: number;
    quotaReached: boolean;
  };
  mongodb: {
    source: UsageSourceTag;
    dataSizeMb: number;
    indexSizeMb: number;
    totalLogicalSizeMb: number;
    storageSizeMb: number;
    freeTierHardCapMb: number;
    softLimitMb: number;
    softLimitReached: boolean;
    note: string;
  };
  vercel: {
    source: UsageSourceTag;
    runningOnVercel: boolean;
    vercelEnv: string;
    vercelRegion: string | null;
    previewAutomationBlocked: boolean;
    note: string;
  };
  email: {
    source: UsageSourceTag;
    sentToday: number;
    maxDailyEmails: number;
    sentThisMonth: number;
    failedThisMonth: number;
    limitReached: boolean;
  };
  jobs: {
    source: UsageSourceTag;
    pending: number;
    running: number;
    completed: number;
    failed: number;
    deadLetter: number;
    avgDurationMs: number;
  };
  hardLimits: {
    freeTierMode: boolean;
    maxDailyWorkerRuns: number;
    maxDailyGeminiRequests: number;
    maxDailyEmails: number;
    githubActionsMonthlyMinutesBudget: number;
    mongodbStorageSoftLimitMb: number;
    aiDailyTokenLimit: number;
  };
}

async function fetchActualGitHubActionsBilling(): Promise<{
  available: boolean;
  totalMinutesUsed?: number;
  includedMinutes?: number;
  note: string;
}> {
  const env = getEnv();
  const parsed = parseCentralWorkerRepo(env.CENTRAL_WORKER_REPOSITORY);
  if (!parsed) {
    return {
      available: false,
      note: "CENTRAL_WORKER_REPOSITORY not configured; showing internal estimates only.",
    };
  }

  try {
    const app = await getGitHubAppAsync();
    const { data: inst } = await app.octokit.request(
      "GET /repos/{owner}/{repo}/installation",
      { owner: parsed.owner, repo: parsed.repo }
    );
    if (!inst?.id) {
      return {
        available: false,
        note: "GitHub App not installed on central repository; showing internal estimates.",
      };
    }
    const octokit = await getInstallationOctokit(inst.id);
    const res = await octokit.request(
      "GET /users/{username}/settings/billing/actions",
      { username: parsed.owner }
    );
    const data = res.data as {
      total_minutes_used?: number;
      included_minutes?: number;
    };
    if (typeof data.total_minutes_used === "number") {
      return {
        available: true,
        totalMinutesUsed: data.total_minutes_used,
        includedMinutes: data.included_minutes ?? 2000,
        note: "Live billing data retrieved from GitHub Actions Billing API.",
      };
    }
  } catch {
    // GitHub App tokens intentionally do not request billing admin scopes
  }

  return {
    available: false,
    note: "GitHub Billing API requires account-level billing scope; displaying internally tracked worker estimates instead.",
  };
}

export async function getFreeTierUsageSnapshot(): Promise<FreeTierUsageSnapshot> {
  await connectDatabase();
  const env = getEnv();
  const now = new Date();
  const todayBucket = now.toISOString().slice(0, 10);
  const monthBucket = now.toISOString().slice(0, 7);
  const startOfUtcDay = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  );
  const startOfUtcMonth = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
  );

  const [
    settings,
    queueHealth,
    geminiTodayAgg,
    geminiMonthAgg,
    emailsSentToday,
    emailsSentMonth,
    emailsFailedMonth,
    dbStats,
    actualGhBilling,
  ] = await Promise.all([
    SystemSettingsModel.findOne({ key: "global" }).lean(),
    getQueueHealthSummary(),
    AIUsageModel.aggregate<{ requests: number; tokens: number }>([
      { $match: { dateBucket: todayBucket, outcome: { $ne: "CACHED" } } },
      {
        $group: {
          _id: null,
          requests: { $sum: 1 },
          tokens: { $sum: "$totalTokens" },
        },
      },
    ]),
    AIUsageModel.aggregate<{ requests: number; tokens: number }>([
      {
        $match: {
          dateBucket: { $regex: `^${monthBucket}` },
          outcome: { $ne: "CACHED" },
        },
      },
      {
        $group: {
          _id: null,
          requests: { $sum: 1 },
          tokens: { $sum: "$totalTokens" },
        },
      },
    ]),
    EmailNotificationModel.countDocuments({
      status: "SENT",
      sentAt: { $gte: startOfUtcDay },
    }),
    EmailNotificationModel.countDocuments({
      status: "SENT",
      sentAt: { $gte: startOfUtcMonth },
    }),
    EmailNotificationModel.countDocuments({
      status: "FAILED",
      createdAt: { $gte: startOfUtcMonth },
    }),
    mongoose.connection.db
      ? mongoose.connection.db
          .command({ dbStats: 1, scale: 1 })
          .catch(() => null)
      : Promise.resolve(null),
    fetchActualGitHubActionsBilling(),
  ]);

  const savedLimits = settings?.freeTierLimits;
  const hardLimits = {
    freeTierMode: savedLimits?.freeTierMode ?? env.FREE_TIER_MODE,
    maxDailyWorkerRuns: savedLimits?.maxDailyWorkerRuns ?? env.MAX_DAILY_WORKER_RUNS,
    maxDailyGeminiRequests:
      savedLimits?.maxDailyGeminiRequests ?? env.MAX_DAILY_GEMINI_REQUESTS,
    maxDailyEmails: savedLimits?.maxDailyEmails ?? env.MAX_DAILY_EMAILS,
    githubActionsMonthlyMinutesBudget:
      savedLimits?.githubActionsMonthlyMinutesBudget ??
      env.GITHUB_ACTIONS_MONTHLY_MINUTES_BUDGET,
    mongodbStorageSoftLimitMb:
      savedLimits?.mongodbStorageSoftLimitMb ?? env.MONGODB_STORAGE_SOFT_LIMIT_MB,
    aiDailyTokenLimit: settings?.aiDailyTokenLimit ?? env.GEMINI_DAILY_TOKEN_LIMIT,
  };

  const ghDispatch = settings?.githubActionsDispatch;
  const runsToday =
    ghDispatch?.dateBucket === todayBucket ? ghDispatch.runsToday || 0 : 0;
  const runsThisMonth =
    ghDispatch?.monthBucket === monthBucket ? ghDispatch.runsThisMonth || 0 : 0;
  const estimatedMinutesThisMonth =
    ghDispatch?.monthBucket === monthBucket
      ? ghDispatch.estimatedMinutesThisMonth || 0
      : 0;
  const effectiveUsedMinutes =
    actualGhBilling.available && typeof actualGhBilling.totalMinutesUsed === "number"
      ? actualGhBilling.totalMinutesUsed
      : estimatedMinutesThisMonth;

  const dailyBudgetExhausted = runsToday >= hardLimits.maxDailyWorkerRuns;
  const monthlyBudgetExhausted =
    effectiveUsedMinutes >= hardLimits.githubActionsMonthlyMinutesBudget;

  const requestsToday = geminiTodayAgg[0]?.requests ?? 0;
  const tokensToday = geminiTodayAgg[0]?.tokens ?? 0;
  const geminiQuotaReached =
    requestsToday >= hardLimits.maxDailyGeminiRequests ||
    tokensToday >= hardLimits.aiDailyTokenLimit;

  const bytesToMb = (b: unknown) =>
    typeof b === "number" ? Number((b / (1024 * 1024)).toFixed(2)) : 0;
  const dataSizeMb = bytesToMb(dbStats?.dataSize);
  const indexSizeMb = bytesToMb(dbStats?.indexSize);
  const storageSizeMb = bytesToMb(dbStats?.storageSize);
  const totalLogicalSizeMb = Number((dataSizeMb + indexSizeMb).toFixed(2));
  const mongoSoftLimitReached =
    totalLogicalSizeMb >= hardLimits.mongodbStorageSoftLimitMb;

  const emailLimitReached = emailsSentToday >= hardLimits.maxDailyEmails;

  const throttledServices: string[] = [];
  if (hardLimits.freeTierMode) {
    if (dailyBudgetExhausted || monthlyBudgetExhausted) {
      throttledServices.push("GitHub Actions Dispatch");
    }
    if (geminiQuotaReached) throttledServices.push("Gemini AI Reviews");
    if (emailLimitReached) throttledServices.push("Gmail SMTP Notifications");
    if (mongoSoftLimitReached) throttledServices.push("MongoDB Storage Soft Cap");
  }

  return {
    generatedAt: now.toISOString(),
    freeTierMode: hardLimits.freeTierMode,
    jobProcessor: env.JOB_PROCESSOR,
    centralWorkerRepository: env.CENTRAL_WORKER_REPOSITORY || null,
    anyHardLimitReached: throttledServices.length > 0,
    throttledServices,
    githubActions: {
      source: actualGhBilling.available ? "ACTUAL_PROVIDER" : "INTERNAL_ESTIMATE",
      actualProviderBilling: actualGhBilling,
      runsToday,
      maxDailyRuns: hardLimits.maxDailyWorkerRuns,
      runsThisMonth,
      estimatedMinutesThisMonth,
      monthlyMinutesBudget: hardLimits.githubActionsMonthlyMinutesBudget,
      estimatedRemainingMinutes: Math.max(
        0,
        hardLimits.githubActionsMonthlyMinutesBudget - effectiveUsedMinutes
      ),
      dailyBudgetExhausted,
      monthlyBudgetExhausted,
      lastDispatchedAt: ghDispatch?.lastDispatchedAt
        ? new Date(ghDispatch.lastDispatchedAt).toISOString()
        : null,
      lastDispatchStatus: ghDispatch?.lastDispatchStatus || null,
      lastWorkerCompletedAt: ghDispatch?.lastWorkerCompletedAt
        ? new Date(ghDispatch.lastWorkerCompletedAt).toISOString()
        : null,
    },
    gemini: {
      source: "INTERNAL_ESTIMATE",
      model: env.GEMINI_MODEL,
      requestsToday,
      maxDailyRequests: hardLimits.maxDailyGeminiRequests,
      tokensToday,
      dailyTokenLimit: hardLimits.aiDailyTokenLimit,
      requestsThisMonth: geminiMonthAgg[0]?.requests ?? 0,
      tokensThisMonth: geminiMonthAgg[0]?.tokens ?? 0,
      quotaReached: geminiQuotaReached,
    },
    mongodb: {
      source: dbStats ? "ACTUAL_PROVIDER" : "INTERNAL_ESTIMATE",
      dataSizeMb,
      indexSizeMb,
      totalLogicalSizeMb,
      storageSizeMb,
      freeTierHardCapMb: 512,
      softLimitMb: hardLimits.mongodbStorageSoftLimitMb,
      softLimitReached: mongoSoftLimitReached,
      note: dbStats
        ? "Measured directly from MongoDB dbStats (M0 Free Tier limit is 512 MB)."
        : "MongoDB dbStats unavailable in current session.",
    },
    vercel: {
      source: "PROVIDER_DASHBOARD_ONLY",
      runningOnVercel: isRunningOnVercel(),
      vercelEnv: env.VERCEL_ENV || "local",
      vercelRegion: env.VERCEL_REGION || null,
      previewAutomationBlocked: isPreviewDeploymentBlocked(),
      note: "Vercel Hobby (non-commercial) bandwidth & function invocation quotas are metered in the Vercel Dashboard and are not unlimited.",
    },
    email: {
      source: "INTERNAL_ESTIMATE",
      sentToday: emailsSentToday,
      maxDailyEmails: hardLimits.maxDailyEmails,
      sentThisMonth: emailsSentMonth,
      failedThisMonth: emailsFailedMonth,
      limitReached: emailLimitReached,
    },
    jobs: {
      source: "ACTUAL_PROVIDER",
      pending: queueHealth.PENDING ?? 0,
      running: queueHealth.RUNNING ?? 0,
      completed: queueHealth.COMPLETED ?? 0,
      failed: queueHealth.FAILED ?? 0,
      deadLetter: queueHealth.DEAD_LETTER ?? 0,
      avgDurationMs: queueHealth.AVG_DURATION_MS ?? 0,
    },
    hardLimits,
  };
}

