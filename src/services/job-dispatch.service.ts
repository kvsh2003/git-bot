import { Octokit } from "@octokit/rest";
import { connectDatabase } from "@/lib/database/connection";
import { getEnv, isPreviewDeploymentBlocked } from "@/config/env";
import { getGitHubAppAsync, getInstallationOctokit } from "@/lib/github/app";
import { SystemSettingsModel } from "@/models";
import { logger } from "@/lib/logger";

export type DispatchTrigger =
  | "webhook"
  | "job_enqueue"
  | "manual"
  | "cron_reconcile";

export interface DispatchRequest {
  trigger: DispatchTrigger;
  deliveryId?: string;
  eventType?: string;
  jobId?: string;
  correlationId?: string;
  force?: boolean;
}

export interface SafeDispatchClientPayload {
  trigger: DispatchTrigger;
  event_type?: string;
  delivery_id?: string;
  job_id?: string;
  correlation_id?: string;
  dispatched_at: string;
}

export interface DispatchResult {
  dispatched: boolean;
  coalesced?: boolean;
  budgetExhausted?: boolean;
  skipped?: boolean;
  reason?: string;
  runsToday?: number;
  maxDailyRuns?: number;
}

export type RepositoryDispatchTransport = (input: {
  owner: string;
  repo: string;
  eventType: "kaishi-process-jobs";
  clientPayload: SafeDispatchClientPayload;
}) => Promise<void>;

let customDispatchTransportForTests: RepositoryDispatchTransport | null = null;

export function setCustomDispatchTransport(
  fn: RepositoryDispatchTransport | null
): void {
  customDispatchTransportForTests = fn;
}

const DISPATCH_COALESCE_WINDOW_MS = 15_000;

export function parseCentralWorkerRepo(raw: string): {
  owner: string;
  repo: string;
} | null {
  const cleaned = raw.trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/i, "");
  const parts = cleaned.split("/").filter(Boolean);
  if (parts.length !== 2) return null;
  const [owner, repo] = parts;
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) {
    return null;
  }
  return { owner, repo };
}

/**
 * Constructs a strictly non-sensitive payload for GitHub repository_dispatch.
 * Never includes credentials, source code, diffs, or confidential tenant data.
 */
export function buildSafeDispatchPayload(
  req: DispatchRequest
): SafeDispatchClientPayload {
  return {
    trigger: req.trigger,
    ...(req.eventType ? { event_type: req.eventType.slice(0, 64) } : {}),
    ...(req.deliveryId ? { delivery_id: req.deliveryId.slice(0, 128) } : {}),
    ...(req.jobId ? { job_id: req.jobId.slice(0, 64) } : {}),
    ...(req.correlationId ? { correlation_id: req.correlationId.slice(0, 64) } : {}),
    dispatched_at: new Date().toISOString(),
  };
}

async function resolveCentralWorkerOctokit(
  owner: string,
  repo: string
): Promise<Octokit> {
  const env = getEnv();

  // 1. Prefer GitHub App installation token scoped to the trusted central repository
  try {
    if (env.CENTRAL_WORKER_INSTALLATION_ID) {
      const instId = Number(env.CENTRAL_WORKER_INSTALLATION_ID);
      if (Number.isFinite(instId) && instId > 0) {
        return await getInstallationOctokit(instId);
      }
    }

    const app = await getGitHubAppAsync();
    const { data: installation } = await app.octokit.request(
      "GET /repos/{owner}/{repo}/installation",
      { owner, repo }
    );
    if (installation?.id) {
      return await getInstallationOctokit(installation.id);
    }
  } catch (appErr) {
    if (!env.CENTRAL_WORKER_DISPATCH_TOKEN) {
      throw appErr;
    }
    logger.warn(
      {
        owner,
        repo,
        err: appErr instanceof Error ? appErr.message : String(appErr),
      },
      "GitHub App installation token unavailable for central worker repo; falling back to restricted CENTRAL_WORKER_DISPATCH_TOKEN"
    );
  }

  // 2. Fallback: restricted fine-grained dispatcher token scoped ONLY to CENTRAL_WORKER_REPOSITORY
  if (env.CENTRAL_WORKER_DISPATCH_TOKEN) {
    return new Octokit({
      auth: env.CENTRAL_WORKER_DISPATCH_TOKEN,
      request: { timeout: 10_000 },
    });
  }

  throw new Error(
    "No authorized GitHub App installation or restricted CENTRAL_WORKER_DISPATCH_TOKEN available for CENTRAL_WORKER_REPOSITORY"
  );
}

/**
 * Triggers the trusted central GitHub Actions workflow via repository_dispatch.
 * - Coalesces bursts into a single worker run to conserve free-tier minutes.
 * - Enforces configurable hard daily/monthly free-tier execution budgets.
 * - Never throws fatally; pending jobs remain durable in MongoDB for scheduled recovery.
 */
export async function dispatchCentralWorker(
  req: DispatchRequest
): Promise<DispatchResult> {
  const env = getEnv();

  if (env.JOB_PROCESSOR !== "github-actions" && !req.force) {
    return {
      dispatched: false,
      skipped: true,
      reason: `JOB_PROCESSOR is '${env.JOB_PROCESSOR}', not 'github-actions'`,
    };
  }

  if (isPreviewDeploymentBlocked()) {
    return {
      dispatched: false,
      skipped: true,
      reason: "Production automation is disabled in Vercel Preview deployments",
    };
  }

  // Prevent recursive dispatch loops when jobs enqueue downstream jobs inside GitHub Actions
  if (process.env.GITHUB_ACTIONS === "true" && !req.force) {
    return {
      dispatched: false,
      skipped: true,
      reason: "Already executing inside GitHub Actions worker runner",
    };
  }

  const parsedRepo = parseCentralWorkerRepo(env.CENTRAL_WORKER_REPOSITORY);
  if (!parsedRepo) {
    return {
      dispatched: false,
      skipped: true,
      reason:
        "CENTRAL_WORKER_REPOSITORY is not configured (expected 'owner/repo'). Job retained in MongoDB.",
    };
  }

  await connectDatabase();
  const now = new Date();
  const todayBucket = now.toISOString().slice(0, 10);
  const monthBucket = now.toISOString().slice(0, 7);

  const settings = await SystemSettingsModel.findOne({ key: "global" }).lean();
  const limits = settings?.freeTierLimits;
  const freeTierMode = limits?.freeTierMode ?? env.FREE_TIER_MODE;
  const maxDailyRuns = limits?.maxDailyWorkerRuns ?? env.MAX_DAILY_WORKER_RUNS;
  const monthlyMinutesBudget =
    limits?.githubActionsMonthlyMinutesBudget ??
    env.GITHUB_ACTIONS_MONTHLY_MINUTES_BUDGET;

  const prev = settings?.githubActionsDispatch;
  const runsToday = prev?.dateBucket === todayBucket ? prev.runsToday || 0 : 0;
  const runsThisMonth =
    prev?.monthBucket === monthBucket ? prev.runsThisMonth || 0 : 0;
  const estimatedMinutesThisMonth =
    prev?.monthBucket === monthBucket ? prev.estimatedMinutesThisMonth || 0 : 0;

  // Hard free-tier budget guard (stops optional dispatches before paid overages)
  if (freeTierMode && !req.force) {
    if (runsToday >= maxDailyRuns) {
      await SystemSettingsModel.findOneAndUpdate(
        { key: "global" },
        {
          $set: {
            "githubActionsDispatch.dateBucket": todayBucket,
            "githubActionsDispatch.runsToday": runsToday,
            "githubActionsDispatch.monthBucket": monthBucket,
            "githubActionsDispatch.runsThisMonth": runsThisMonth,
            "githubActionsDispatch.estimatedMinutesThisMonth": estimatedMinutesThisMonth,
            "githubActionsDispatch.lastDispatchStatus": "BUDGET_EXHAUSTED",
            "githubActionsDispatch.lastDispatchError": `Daily worker run limit (${maxDailyRuns}) reached`,
          },
        },
        { upsert: true }
      ).catch(() => {});

      logger.warn(
        { runsToday, maxDailyRuns },
        "Free-tier daily GitHub Actions worker run budget exhausted; retaining jobs in MongoDB"
      );

      return {
        dispatched: false,
        budgetExhausted: true,
        runsToday,
        maxDailyRuns,
        reason: `Daily worker run limit (${runsToday}/${maxDailyRuns}) reached; pending jobs retained in MongoDB for later recovery.`,
      };
    }

    if (estimatedMinutesThisMonth >= monthlyMinutesBudget) {
      await SystemSettingsModel.findOneAndUpdate(
        { key: "global" },
        {
          $set: {
            "githubActionsDispatch.lastDispatchStatus": "BUDGET_EXHAUSTED",
            "githubActionsDispatch.lastDispatchError": `Monthly GitHub Actions minutes budget (${monthlyMinutesBudget}m) reached`,
          },
        },
        { upsert: true }
      ).catch(() => {});

      return {
        dispatched: false,
        budgetExhausted: true,
        runsToday,
        maxDailyRuns,
        reason: `Monthly estimated GitHub Actions budget (${estimatedMinutesThisMonth}/${monthlyMinutesBudget} min) reached; pending jobs retained in MongoDB.`,
      };
    }

    // Coalesce burst events within 15s into a single batched worker invocation
    if (
      prev?.lastDispatchedAt &&
      prev.lastDispatchStatus === "DISPATCHED" &&
      now.getTime() - new Date(prev.lastDispatchedAt).getTime() <
        DISPATCH_COALESCE_WINDOW_MS
    ) {
      await SystemSettingsModel.findOneAndUpdate(
        { key: "global" },
        {
          $set: {
            "githubActionsDispatch.lastDispatchStatus": "COALESCED",
          },
        },
        { upsert: true }
      ).catch(() => {});

      return {
        dispatched: false,
        coalesced: true,
        runsToday,
        maxDailyRuns,
        reason: "Coalesced into recently dispatched GitHub Actions worker run",
      };
    }
  }

  const clientPayload = buildSafeDispatchPayload(req);

  try {
    if (customDispatchTransportForTests) {
      await customDispatchTransportForTests({
        owner: parsedRepo.owner,
        repo: parsedRepo.repo,
        eventType: "kaishi-process-jobs",
        clientPayload,
      });
    } else {
      const octokit = await resolveCentralWorkerOctokit(
        parsedRepo.owner,
        parsedRepo.repo
      );
      await octokit.repos.createDispatchEvent({
        owner: parsedRepo.owner,
        repo: parsedRepo.repo,
        event_type: "kaishi-process-jobs",
        client_payload: clientPayload as unknown as Record<string, unknown>,
      });
    }

    await SystemSettingsModel.findOneAndUpdate(
      { key: "global" },
      {
        $set: {
          "githubActionsDispatch.dateBucket": todayBucket,
          "githubActionsDispatch.runsToday": runsToday + 1,
          "githubActionsDispatch.monthBucket": monthBucket,
          "githubActionsDispatch.runsThisMonth": runsThisMonth + 1,
          "githubActionsDispatch.estimatedMinutesThisMonth":
            estimatedMinutesThisMonth,
          "githubActionsDispatch.lastDispatchedAt": now,
          "githubActionsDispatch.lastDispatchStatus": "DISPATCHED",
          "githubActionsDispatch.lastDispatchError": undefined,
        },
      },
      { upsert: true }
    );

    logger.info(
      {
        centralRepo: `${parsedRepo.owner}/${parsedRepo.repo}`,
        trigger: req.trigger,
        runsToday: runsToday + 1,
        maxDailyRuns,
      },
      "Dispatched central GitHub Actions worker via repository_dispatch"
    );

    return {
      dispatched: true,
      runsToday: runsToday + 1,
      maxDailyRuns,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    logger.error(
      {
        centralRepo: `${parsedRepo.owner}/${parsedRepo.repo}`,
        trigger: req.trigger,
        err: errMsg,
      },
      "Failed to dispatch central GitHub Actions worker; pending jobs retained in MongoDB"
    );

    await SystemSettingsModel.findOneAndUpdate(
      { key: "global" },
      {
        $set: {
          "githubActionsDispatch.lastDispatchStatus": "FAILED",
          "githubActionsDispatch.lastDispatchError": errMsg.slice(0, 500),
        },
      },
      { upsert: true }
    ).catch(() => {});

    return {
      dispatched: false,
      runsToday,
      maxDailyRuns,
      reason: `GitHub Actions dispatch failed (${errMsg.slice(0, 200)}); job retained in MongoDB for scheduled recovery.`,
    };
  }
}

