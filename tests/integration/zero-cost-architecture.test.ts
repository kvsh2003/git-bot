import fs from "fs";
import path from "path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { resetEnvCache } from "@/config/env";
import {
  buildSafeDispatchPayload,
  dispatchCentralWorker,
  parseCentralWorkerRepo,
  setCustomDispatchTransport,
} from "@/services/job-dispatch.service";
import { isLocalGitSimulationAllowed } from "@/modules/conflict-detection/conflict.engine";

const mockSettingsFindOne = vi.fn();
const mockSettingsUpdate = vi.fn();
const mockAcquireNextJob = vi.fn();
const mockCompleteJob = vi.fn();
const mockFailJob = vi.fn();
const mockRecoverStaleJobs = vi.fn();
const mockRenewJobLease = vi.fn();
const mockAssertTenant = vi.fn();
const mockDispatchJobByType = vi.fn();
const mockPrFindById = vi.fn();
const mockEmailCount = vi.fn();

vi.mock("@/lib/database/connection", () => ({
  connectDatabase: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/models", () => ({
  SystemSettingsModel: {
    findOne: (...args: unknown[]) => ({
      lean: () => mockSettingsFindOne(...args),
    }),
    findOneAndUpdate: (...args: unknown[]) => mockSettingsUpdate(...args),
  },
  PullRequestModel: {
    findById: (...args: unknown[]) => ({
      lean: () => mockPrFindById(...args),
    }),
  },
  EmailNotificationModel: {
    countDocuments: (...args: unknown[]) => mockEmailCount(...args),
  },
}));

vi.mock("@/lib/queue/job-queue", () => ({
  acquireNextJob: (...args: unknown[]) => mockAcquireNextJob(...args),
  completeJob: (...args: unknown[]) => mockCompleteJob(...args),
  failJob: (...args: unknown[]) => mockFailJob(...args),
  recoverStaleJobs: (...args: unknown[]) => mockRecoverStaleJobs(...args),
  renewJobLease: (...args: unknown[]) => mockRenewJobLease(...args),
}));

vi.mock("@/lib/queue/serverless-runner", () => ({
  assertJobTenantIntegrity: (...args: unknown[]) => mockAssertTenant(...args),
  dispatchJobByType: (...args: unknown[]) => mockDispatchJobByType(...args),
  TerminalJobError: class TerminalJobError extends Error {},
}));

vi.mock("@/modules/reconciliation/reconcile.service", () => ({
  runReconciliationCycle: vi.fn().mockResolvedValue({ staleLeasesRecovered: 1 }),
}));

describe("Zero-Cost GitHub Actions Dispatcher & Free-Tier Budget Enforcement", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv };
    process.env.JOB_PROCESSOR = "github-actions";
    process.env.CENTRAL_WORKER_REPOSITORY = "kvsh2003/git-bot";
    process.env.FREE_TIER_MODE = "true";
    process.env.MAX_DAILY_WORKER_RUNS = "20";
    delete process.env.GITHUB_ACTIONS;
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
    delete process.env.ALLOW_PREVIEW_AUTOMATION;
    resetEnvCache();
    setCustomDispatchTransport(null);
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    resetEnvCache();
    setCustomDispatchTransport(null);
  });

  it("parses valid central worker repository identifiers safely", () => {
    expect(parseCentralWorkerRepo("kvsh2003/git-bot")).toEqual({
      owner: "kvsh2003",
      repo: "git-bot",
    });
    expect(parseCentralWorkerRepo("https://github.com/kvsh2003/git-bot.git")).toEqual({
      owner: "kvsh2003",
      repo: "git-bot",
    });
    expect(parseCentralWorkerRepo("invalid-repo")).toBeNull();
    expect(parseCentralWorkerRepo("owner/repo;rm -rf /")).toBeNull();
  });

  it("constructs strictly non-sensitive repository_dispatch payloads with zero secrets or source code", () => {
    const payload = buildSafeDispatchPayload({
      trigger: "webhook",
      deliveryId: "del-123",
      eventType: "pull_request",
      jobId: "job-123",
      correlationId: "corr-1",
    });

    expect(payload).toMatchObject({
      trigger: "webhook",
      delivery_id: "del-123",
      event_type: "pull_request",
      job_id: "job-123",
      correlation_id: "corr-1",
    });
    expect(JSON.stringify(payload)).not.toMatch(/API_KEY|SECRET|PRIVATE KEY|password|diff/i);
  });

  it("dispatches repository_dispatch to central repo and records daily budget usage", async () => {
    const transport = vi.fn().mockResolvedValue(undefined);
    setCustomDispatchTransport(transport);
    mockSettingsFindOne.mockResolvedValueOnce(null);
    mockSettingsUpdate.mockResolvedValueOnce({});

    const res = await dispatchCentralWorker({
      trigger: "webhook",
      deliveryId: "del-001",
      eventType: "pull_request",
    });

    expect(res.dispatched).toBe(true);
    expect(res.runsToday).toBe(1);
    expect(transport).toHaveBeenCalledWith(
      expect.objectContaining({
        owner: "kvsh2003",
        repo: "git-bot",
        eventType: "kaishi-process-jobs",
      })
    );
  });

  it("coalesces burst webhook events within 15 seconds into one worker run", async () => {
    const transport = vi.fn().mockResolvedValue(undefined);
    setCustomDispatchTransport(transport);
    const today = new Date().toISOString().slice(0, 10);
    const month = new Date().toISOString().slice(0, 7);
    mockSettingsFindOne.mockResolvedValueOnce({
      githubActionsDispatch: {
        dateBucket: today,
        runsToday: 3,
        monthBucket: month,
        runsThisMonth: 10,
        estimatedMinutesThisMonth: 15,
        lastDispatchedAt: new Date(Date.now() - 4000),
        lastDispatchStatus: "DISPATCHED",
      },
    });
    mockSettingsUpdate.mockResolvedValueOnce({});

    const res = await dispatchCentralWorker({
      trigger: "webhook",
      deliveryId: "del-burst-2",
    });

    expect(res.dispatched).toBe(false);
    expect(res.coalesced).toBe(true);
    expect(transport).not.toHaveBeenCalled();
  });

  it("stops dispatching when MAX_DAILY_WORKER_RUNS free-tier budget is exhausted", async () => {
    const transport = vi.fn().mockResolvedValue(undefined);
    setCustomDispatchTransport(transport);
    const today = new Date().toISOString().slice(0, 10);
    const month = new Date().toISOString().slice(0, 7);
    mockSettingsFindOne.mockResolvedValueOnce({
      githubActionsDispatch: {
        dateBucket: today,
        runsToday: 20,
        monthBucket: month,
        runsThisMonth: 20,
        estimatedMinutesThisMonth: 40,
      },
    });
    mockSettingsUpdate.mockResolvedValueOnce({});

    const res = await dispatchCentralWorker({ trigger: "webhook" });
    expect(res.dispatched).toBe(false);
    expect(res.budgetExhausted).toBe(true);
    expect(transport).not.toHaveBeenCalled();
  });

  it("blocks dispatch in Vercel Preview deployments unless ALLOW_PREVIEW_AUTOMATION=true", async () => {
    process.env.VERCEL_ENV = "preview";
    process.env.ALLOW_PREVIEW_AUTOMATION = "false";
    resetEnvCache();

    const transport = vi.fn().mockResolvedValue(undefined);
    setCustomDispatchTransport(transport);

    const res = await dispatchCentralWorker({ trigger: "webhook" });
    expect(res.dispatched).toBe(false);
    expect(res.skipped).toBe(true);
    expect(transport).not.toHaveBeenCalled();
  });

  it("retains pending jobs safely when GitHub repository_dispatch fails transiently", async () => {
    const transport = vi.fn().mockRejectedValue(new Error("GitHub 502 Bad Gateway"));
    setCustomDispatchTransport(transport);
    mockSettingsFindOne.mockResolvedValueOnce(null);
    mockSettingsUpdate.mockResolvedValueOnce({});

    const res = await dispatchCentralWorker({ trigger: "webhook", deliveryId: "del-err" });
    expect(res.dispatched).toBe(false);
    expect(res.reason).toContain("retained in MongoDB");
  });
});

describe("Finite GitHub Actions Worker Batch Execution", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.resetAllMocks();
    process.env = { ...originalEnv };
    process.env.JOB_PROCESSOR = "github-actions";
    delete process.env.VERCEL_ENV;
    resetEnvCache();
    mockRecoverStaleJobs.mockResolvedValue(0);
    mockSettingsFindOne.mockResolvedValue(null);
    mockSettingsUpdate.mockResolvedValue({});
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    resetEnvCache();
  });

  it("processes a bounded batch of jobs up to MAX_JOBS_PER_RUN and terminates cleanly", async () => {
    const { processJobBatch } = await import("@/workers/process-jobs");

    mockAcquireNextJob
      .mockResolvedValueOnce({
        _id: { toString: () => "job-1" },
        type: "WEBHOOK_PROCESSING",
        payload: { deliveryId: "d1" },
        timeoutMs: 30_000,
      })
      .mockResolvedValueOnce({
        _id: { toString: () => "job-2" },
        type: "CONFLICT_DETECTION",
        payload: { pullRequestId: "pr-1" },
        timeoutMs: 30_000,
      })
      .mockResolvedValueOnce({
        _id: { toString: () => "job-3" },
        type: "AI_CODE_REVIEW",
        payload: { pullRequestId: "pr-1" },
        timeoutMs: 30_000,
      });

    mockAssertTenant.mockResolvedValue(undefined);
    mockDispatchJobByType.mockResolvedValue({ ok: true });
    mockCompleteJob.mockResolvedValue(undefined);

    const report = await processJobBatch({ maxJobs: 2, maxRuntimeSeconds: 120 });

    expect(report.processed).toBe(2);
    expect(report.succeeded).toBe(2);
    expect(report.stoppedReason).toBe("MAX_JOBS_REACHED");
    expect(mockAssertTenant).toHaveBeenCalledTimes(2);
    expect(mockCompleteJob).toHaveBeenCalledTimes(2);
  });

  it("skips obsolete commit AI_CODE_REVIEW jobs without invoking Gemini", async () => {
    const { processJobBatch } = await import("@/workers/process-jobs");

    mockAcquireNextJob
      .mockResolvedValueOnce({
        _id: { toString: () => "job-stale-sha" },
        type: "AI_CODE_REVIEW",
        pullRequestId: "pr-42",
        payload: { pullRequestId: "pr-42", headSha: "old1111111" },
        timeoutMs: 30_000,
      })
      .mockResolvedValueOnce(null);

    mockAssertTenant.mockResolvedValue(undefined);
    mockPrFindById.mockResolvedValueOnce({
      headSha: "new2222222",
      state: "open",
    });
    mockCompleteJob.mockResolvedValue(undefined);

    const report = await processJobBatch({ maxJobs: 5 });

    expect(report.processed).toBe(1);
    expect(report.skippedObsolete).toBe(1);
    expect(mockDispatchJobByType).not.toHaveBeenCalled();
    expect(mockCompleteJob).toHaveBeenCalledWith(
      "job-stale-sha",
      expect.any(String),
      expect.objectContaining({ skipped: true }),
      expect.any(Number)
    );
  });

  it("enforces tenant isolation inside the finite worker and fails unauthorized cross-tenant jobs", async () => {
    const { processJobBatch } = await import("@/workers/process-jobs");

    mockAcquireNextJob
      .mockResolvedValueOnce({
        _id: { toString: () => "job-cross-tenant" },
        type: "PULL_REQUEST_ANALYSIS",
        payload: {},
        timeoutMs: 30_000,
      })
      .mockResolvedValueOnce(null);

    mockAssertTenant.mockRejectedValueOnce(new Error("Tenant isolation violation"));
    mockFailJob.mockResolvedValueOnce("DEAD_LETTER");

    const report = await processJobBatch({ maxJobs: 5 });

    expect(report.failed).toBe(1);
    expect(report.deadLettered).toBe(1);
    expect(mockDispatchJobByType).not.toHaveBeenCalled();
  });
});

describe("Conflict Detection Runner Policy, Daily Email Cap & Workflow Integrity", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    resetEnvCache();
  });

  it("allows isolated Git simulation in GitHub Actions runners but never on Vercel runtime", () => {
    process.env.GITHUB_ACTIONS = "true";
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
    resetEnvCache();
    expect(isLocalGitSimulationAllowed()).toBe(true);

    process.env.VERCEL = "1";
    resetEnvCache();
    expect(isLocalGitSimulationAllowed()).toBe(false);
  });

  it("enforces daily Gmail SMTP sending limit", async () => {
    const { isDailyEmailLimitReached } = await import("@/modules/email/email.service");
    mockEmailCount.mockResolvedValueOnce(100);
    const capHit = await isDailyEmailLimitReached(100);
    expect(capHit).toEqual({ reached: true, sentToday: 100, limit: 100 });

    mockEmailCount.mockResolvedValueOnce(12);
    const underCap = await isDailyEmailLimitReached(100);
    expect(underCap).toEqual({ reached: false, sentToday: 12, limit: 100 });
  });

  it("ships trusted GitHub Actions workflows and Hobby-compatible vercel.json with zero paid queue triggers", () => {
    const root = process.cwd();
    const automationYml = fs.readFileSync(
      path.join(root, ".github/workflows/automation-worker.yml"),
      "utf8"
    );
    const recoveryYml = fs.readFileSync(
      path.join(root, ".github/workflows/recovery-worker.yml"),
      "utf8"
    );
    const vercelCfg = JSON.parse(
      fs.readFileSync(path.join(root, "vercel.json"), "utf8")
    ) as {
      functions: Record<string, { experimentalTriggers?: unknown }>;
      crons: Array<{ path: string; schedule: string }>;
    };

    expect(automationYml).toContain("repository_dispatch:");
    expect(automationYml).toContain("kaishi-process-jobs");
    expect(automationYml).toContain("workflow_dispatch:");
    expect(automationYml).toContain("npm run worker:once");
    expect(automationYml).toContain("cache: \"npm\"");
    expect(automationYml).not.toContain("npm run build");
    expect(automationYml).not.toContain("pull_request");
    expect(automationYml).toContain("GITHUB_APP_ID: ${{ secrets.BOT_APP_ID }}");
    expect(automationYml).toContain("GITHUB_APP_SLUG: ${{ secrets.BOT_APP_SLUG }}");
    expect(automationYml).toContain("GITHUB_APP_PRIVATE_KEY: ${{ secrets.BOT_APP_PRIVATE_KEY }}");

    expect(recoveryYml).toContain("schedule:");
    expect(recoveryYml).toContain("npm run worker:recover");
    expect(recoveryYml).not.toContain("pull_request");
    expect(recoveryYml).toContain("GITHUB_APP_ID: ${{ secrets.BOT_APP_ID }}");
    expect(recoveryYml).toContain("GITHUB_APP_SLUG: ${{ secrets.BOT_APP_SLUG }}");
    expect(recoveryYml).toContain("GITHUB_APP_PRIVATE_KEY: ${{ secrets.BOT_APP_PRIVATE_KEY }}");

    // Enforce GitHub Actions secret naming restriction across EVERY workflow file
    const workflowsDir = path.join(root, ".github/workflows");
    for (const file of fs.readdirSync(workflowsDir)) {
      if (!file.endsWith(".yml") && !file.endsWith(".yaml")) continue;
      const content = fs.readFileSync(path.join(workflowsDir, file), "utf8");
      expect(content).not.toMatch(/secrets\.GITHUB_/);
      // Untrusted pull_request workflows must never reference any production secrets
      if (content.includes("pull_request:")) {
        expect(content).not.toMatch(/secrets\./);
      }
    }

    for (const fn of Object.values(vercelCfg.functions)) {
      expect(fn.experimentalTriggers).toBeUndefined();
    }
    expect(vercelCfg.crons).toEqual([
      { path: "/api/cron/reconcile", schedule: "0 3 * * *" },
    ]);
  });
});
