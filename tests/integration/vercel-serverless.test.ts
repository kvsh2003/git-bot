import fs from "fs";
import path from "path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { resetEnvCache } from "@/config/env";
import {
  getQueueTopicForJobType,
  publishToVercelQueue,
  queueEnvelopeSchema,
  setCustomQueueSender,
  VERCEL_QUEUE_TOPICS,
} from "@/lib/queue/vercel-queue";
import {
  evaluateGitHubMergeability,
  isLocalGitSimulationAllowed,
} from "@/modules/conflict-detection/conflict.engine";
import { normalizePrivateKeyPem } from "@/lib/github/app";
import { verifyCronAuthorization } from "@/app/api/cron/reconcile/route";
import { sendViaHttpEmailProvider } from "@/modules/email/email.service";

const mockJobFindById = vi.fn();
const mockJobFindOneAndUpdate = vi.fn();
const mockJobFind = vi.fn();
const mockJobUpdateOne = vi.fn();
const mockJobCreate = vi.fn();
const mockJobFindOne = vi.fn();
const mockRepoFindById = vi.fn();
const mockPrFindById = vi.fn();
const mockDispatchWebhook = vi.fn();

vi.mock("@/lib/database/connection", () => ({
  connectDatabase: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/models", () => ({
  BackgroundJobModel: {
    findById: (...args: unknown[]) => mockJobFindById(...args),
    findOneAndUpdate: (...args: unknown[]) => mockJobFindOneAndUpdate(...args),
    find: (...args: unknown[]) => ({
      sort: () => ({ limit: () => mockJobFind(...args) }),
      limit: () => mockJobFind(...args),
    }),
    updateOne: (...args: unknown[]) => mockJobUpdateOne(...args),
    create: (...args: unknown[]) => mockJobCreate(...args),
    findOne: (...args: unknown[]) => mockJobFindOne(...args),
  },
  RepositoryModel: {
    findById: (...args: unknown[]) => ({
      lean: () => mockRepoFindById(...args),
    }),
  },
  PullRequestModel: {
    findById: (...args: unknown[]) => ({
      lean: () => mockPrFindById(...args),
    }),
  },
}));

vi.mock("@/models/BackgroundJob", () => ({
  BackgroundJobModel: {
    findById: (...args: unknown[]) => mockJobFindById(...args),
    findOneAndUpdate: (...args: unknown[]) => mockJobFindOneAndUpdate(...args),
    find: (...args: unknown[]) => ({
      sort: () => ({ limit: () => mockJobFind(...args) }),
      limit: () => mockJobFind(...args),
    }),
    updateOne: (...args: unknown[]) => mockJobUpdateOne(...args),
    create: (...args: unknown[]) => mockJobCreate(...args),
    findOne: (...args: unknown[]) => mockJobFindOne(...args),
  },
}));

vi.mock("@/modules/github/webhook.service", () => ({
  dispatchWebhookEvent: (...args: unknown[]) => mockDispatchWebhook(...args),
}));

describe("Vercel Queues Architecture & Routing", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv };
    process.env.JOB_PROCESSOR = "vercel";
    delete process.env.VERCEL;
    delete process.env.VERCEL_ENV;
    delete process.env.ALLOW_PREVIEW_AUTOMATION;
    resetEnvCache();
    setCustomQueueSender(null);
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    resetEnvCache();
    setCustomQueueSender(null);
  });

  it("maps every job type to the expected Vercel Queue topic", () => {
    expect(getQueueTopicForJobType("WEBHOOK_PROCESSING")).toBe(VERCEL_QUEUE_TOPICS.WEBHOOKS);
    expect(getQueueTopicForJobType("PULL_REQUEST_ANALYSIS")).toBe(VERCEL_QUEUE_TOPICS.PR_ANALYSIS);
    expect(getQueueTopicForJobType("CONFLICT_DETECTION")).toBe(VERCEL_QUEUE_TOPICS.PR_ANALYSIS);
    expect(getQueueTopicForJobType("AI_CODE_REVIEW")).toBe(VERCEL_QUEUE_TOPICS.AI_REVIEW);
    expect(getQueueTopicForJobType("POLICY_EVALUATION")).toBe(VERCEL_QUEUE_TOPICS.MERGE);
    expect(getQueueTopicForJobType("AUTO_MERGE")).toBe(VERCEL_QUEUE_TOPICS.MERGE);
    expect(getQueueTopicForJobType("EMAIL_NOTIFICATION")).toBe(VERCEL_QUEUE_TOPICS.EMAIL);
  });

  it("validates queue message envelopes with Zod", () => {
    const valid = queueEnvelopeSchema.safeParse({
      jobId: "65f000000000000000000001",
      type: "PULL_REQUEST_ANALYSIS",
      idempotencyKey: "pr:1:42:abc",
    });
    expect(valid.success).toBe(true);

    const invalid = queueEnvelopeSchema.safeParse({
      jobId: "",
      type: "UNKNOWN_TYPE",
    });
    expect(invalid.success).toBe(false);
  });

  it("publishes to Vercel Queues using idempotencyKey and bounded delaySeconds", async () => {
    const sender = vi.fn().mockResolvedValue({ messageId: "msg_123" });
    setCustomQueueSender(sender);

    const res = await publishToVercelQueue({
      topic: VERCEL_QUEUE_TOPICS.PR_ANALYSIS,
      envelope: {
        jobId: "job-1",
        type: "CONFLICT_DETECTION",
        organizationId: "org-1",
      },
      idempotencyKey: "conflict:1:2:sha",
      delaySeconds: 15,
    });

    expect(res).toEqual({
      messageId: "msg_123",
    });
    expect(sender).toHaveBeenCalledWith(
      VERCEL_QUEUE_TOPICS.PR_ANALYSIS,
      expect.objectContaining({ jobId: "job-1", organizationId: "org-1" }),
      expect.objectContaining({
        idempotencyKey: "conflict:1:2:sha",
        delaySeconds: 15,
      })
    );
  });

  it("persists transactional outbox state when queue publishing succeeds or temporarily fails", async () => {
    const { enqueueJob } = await import("@/lib/queue/job-queue");

    // Case 1: Publish succeeds -> marked publishedToQueue: true
    const okSender = vi.fn().mockResolvedValue({ messageId: "msg_ok_1" });
    setCustomQueueSender(okSender);
    mockJobCreate.mockResolvedValueOnce({
      _id: { toString: () => "job-ok-1" },
      type: "WEBHOOK_PROCESSING",
      idempotencyKey: "webhook:del-1",
      publishedToQueue: false,
      status: "PENDING",
    });
    mockJobUpdateOne.mockResolvedValue({ modifiedCount: 1 });

    const okRes = await enqueueJob({
      type: "WEBHOOK_PROCESSING",
      idempotencyKey: "webhook:del-1",
      payload: { deliveryId: "del-1" },
    });

    expect(okRes.created).toBe(true);
    expect(okRes.publishedToQueue).toBe(true);
    expect(okRes.queueMessageId).toBe("msg_ok_1");

    // Case 2: Publish throws -> job stays durable in MongoDB with publishedToQueue: false for Cron recovery
    const failingSender = vi.fn().mockRejectedValue(new Error("Vercel Queue transient 503"));
    setCustomQueueSender(failingSender);
    mockJobCreate.mockResolvedValueOnce({
      _id: { toString: () => "job-outbox-2" },
      type: "WEBHOOK_PROCESSING",
      idempotencyKey: "webhook:del-2",
      publishedToQueue: false,
      status: "PENDING",
    });

    const outboxRes = await enqueueJob({
      type: "WEBHOOK_PROCESSING",
      idempotencyKey: "webhook:del-2",
      payload: { deliveryId: "del-2" },
    });

    expect(outboxRes.created).toBe(true);
    expect(outboxRes.publishedToQueue).toBe(false);
    expect(mockJobUpdateOne).toHaveBeenCalledWith(
      { _id: expect.anything() },
      expect.objectContaining({
        $set: expect.objectContaining({
          publishedToQueue: false,
          lastError: expect.stringContaining("Queue publish deferred"),
        }),
      })
    );
  });

  it("republishes unpublished MongoDB outbox jobs during recovery", async () => {
    const { republishOutboxJobs } = await import("@/lib/queue/job-queue");
    const sender = vi.fn().mockResolvedValue({ messageId: "msg_recovered" });
    setCustomQueueSender(sender);

    mockJobFind.mockResolvedValueOnce([
      {
        _id: { toString: () => "job-pending-outbox" },
        type: "PULL_REQUEST_ANALYSIS",
        idempotencyKey: "pr:1:2:sha",
        publishedToQueue: false,
        status: "PENDING",
      },
    ]);
    mockJobUpdateOne.mockResolvedValue({ modifiedCount: 1 });

    const res = await republishOutboxJobs(20);
    expect(res).toEqual({ scanned: 1, published: 1, failed: 0 });
    expect(sender).toHaveBeenCalledTimes(1);
  });
});

describe("Serverless Queue Consumer Execution, Security & Tenant Isolation", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv };
    process.env.JOB_PROCESSOR = "vercel";
    delete process.env.VERCEL_ENV;
    delete process.env.ALLOW_PREVIEW_AUTOMATION;
    resetEnvCache();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    resetEnvCache();
  });

  it("blocks queue consumer execution in Vercel Preview deployments unless explicitly allowed", async () => {
    process.env.VERCEL_ENV = "preview";
    process.env.ALLOW_PREVIEW_AUTOMATION = "false";
    resetEnvCache();

    const { executeServerlessQueueMessage } = await import("@/lib/queue/serverless-runner");
    const result = await executeServerlessQueueMessage(
      { jobId: "job-1", type: "WEBHOOK_PROCESSING", idempotencyKey: "wh:1" },
      { messageId: "m1", deliveryCount: 1, topicName: "kaishi-webhooks" }
    );

    expect(result.status).toBe("SKIPPED_PREVIEW");
    expect(mockJobFindById).not.toHaveBeenCalled();
  });

  it("rejects malformed queue envelopes with TerminalJobError", async () => {
    const { executeServerlessQueueMessage, TerminalJobError } = await import(
      "@/lib/queue/serverless-runner"
    );
    await expect(
      executeServerlessQueueMessage(
        { bad: "payload" },
        { messageId: "m-bad", deliveryCount: 1, topicName: "kaishi-webhooks" }
      )
    ).rejects.toBeInstanceOf(TerminalJobError);
  });

  it("skips duplicate delivery for already completed jobs idempotently", async () => {
    const { executeServerlessQueueMessage } = await import("@/lib/queue/serverless-runner");
    mockJobFindById.mockResolvedValueOnce({
      _id: { toString: () => "job-done" },
      status: "COMPLETED",
      type: "WEBHOOK_PROCESSING",
    });

    const res = await executeServerlessQueueMessage(
      { jobId: "job-done", type: "WEBHOOK_PROCESSING", idempotencyKey: "wh:done" },
      { messageId: "m-dup", deliveryCount: 2, topicName: "kaishi-webhooks" }
    );

    expect(res.status).toBe("SKIPPED_DUPLICATE");
    expect(mockDispatchWebhook).not.toHaveBeenCalled();
  });

  it("prevents cross-workspace access when envelope organizationId mismatches persisted job", async () => {
    const { executeServerlessQueueMessage, TerminalJobError } = await import(
      "@/lib/queue/serverless-runner"
    );
    mockJobFindById.mockResolvedValueOnce({
      _id: { toString: () => "job-org-a" },
      status: "PENDING",
      type: "WEBHOOK_PROCESSING",
      organizationId: { toString: () => "org-a" },
    });

    await expect(
      executeServerlessQueueMessage(
        {
          jobId: "job-org-a",
          type: "WEBHOOK_PROCESSING",
          idempotencyKey: "wh:org-a",
          organizationId: "org-b-spoofed",
        },
        { messageId: "m-spoof", deliveryCount: 1, topicName: "kaishi-webhooks" }
      )
    ).rejects.toBeInstanceOf(TerminalJobError);
  });

  it("enforces repository-to-workspace tenant integrity inside queue execution", async () => {
    const { assertJobTenantIntegrity } = await import("@/lib/queue/serverless-runner");
    mockRepoFindById.mockResolvedValueOnce({
      organizationId: { toString: () => "org-other" },
    });

    await expect(
      assertJobTenantIntegrity({
        organizationId: { toString: () => "org-a" },
        repositoryId: { toString: () => "repo-99" },
      } as never)
    ).rejects.toThrow("Tenant isolation violation");
  });

  it("executes a valid webhook job, claims lease, dispatches handler, and completes cleanly", async () => {
    const { executeServerlessQueueMessage } = await import("@/lib/queue/serverless-runner");
    const jobDoc = {
      _id: { toString: () => "job-wh-1" },
      status: "PENDING",
      type: "WEBHOOK_PROCESSING",
      attempts: 0,
      maxAttempts: 5,
      timeoutMs: 30_000,
      payload: { deliveryId: "del-100" },
    };
    mockJobFindById.mockResolvedValueOnce(jobDoc);
    mockJobFindOneAndUpdate.mockResolvedValueOnce({ ...jobDoc, status: "RUNNING", attempts: 1 });
    mockDispatchWebhook.mockResolvedValueOnce(undefined);
    mockJobUpdateOne.mockResolvedValueOnce({ modifiedCount: 1 });

    const res = await executeServerlessQueueMessage(
      { jobId: "job-wh-1", type: "WEBHOOK_PROCESSING", idempotencyKey: "webhook:del-100" },
      { messageId: "m-100", deliveryCount: 1, topicName: "kaishi-webhooks" }
    );

    expect(res.status).toBe("COMPLETED");
    expect(mockDispatchWebhook).toHaveBeenCalledWith("del-100");
    expect(mockJobUpdateOne).toHaveBeenCalledWith(
      expect.objectContaining({ _id: "job-wh-1" }),
      expect.objectContaining({
        $set: expect.objectContaining({ status: "COMPLETED" }),
      })
    );
  });

  it("marks failed job for exponential retry when attempts remain, and DEAD_LETTER on exhaustion", async () => {
    const { executeServerlessQueueMessage, TerminalJobError } = await import(
      "@/lib/queue/serverless-runner"
    );
    const retryableJob = {
      _id: { toString: () => "job-fail-1" },
      status: "PENDING",
      type: "WEBHOOK_PROCESSING",
      attempts: 1,
      maxAttempts: 5,
      timeoutMs: 30_000,
      payload: { deliveryId: "del-fail" },
    };
    mockJobFindById.mockResolvedValueOnce(retryableJob);
    mockJobFindOneAndUpdate.mockResolvedValueOnce({ ...retryableJob, status: "RUNNING", attempts: 2 });
    mockDispatchWebhook.mockRejectedValueOnce(new Error("Transient GitHub 502"));
    mockJobUpdateOne.mockResolvedValueOnce({ modifiedCount: 1 });

    await expect(
      executeServerlessQueueMessage(
        { jobId: "job-fail-1", type: "WEBHOOK_PROCESSING", idempotencyKey: "webhook:del-fail" },
        { messageId: "m-fail-1", deliveryCount: 2, topicName: "kaishi-webhooks" }
      )
    ).rejects.toThrow("Transient GitHub 502");

    // Exhausted attempts -> TerminalJobError (DEAD_LETTER)
    const exhaustedJob = { ...retryableJob, _id: { toString: () => "job-dlq-1" }, attempts: 4, maxAttempts: 5 };
    mockJobFindById.mockResolvedValueOnce(exhaustedJob);
    mockJobFindOneAndUpdate.mockResolvedValueOnce({ ...exhaustedJob, status: "RUNNING", attempts: 5 });
    mockDispatchWebhook.mockRejectedValueOnce(new Error("Permanent failure"));
    mockJobUpdateOne.mockResolvedValueOnce({ modifiedCount: 1 });

    await expect(
      executeServerlessQueueMessage(
        { jobId: "job-dlq-1", type: "WEBHOOK_PROCESSING", idempotencyKey: "webhook:del-dlq" },
        { messageId: "m-fail-5", deliveryCount: 5, topicName: "kaishi-webhooks" }
      )
    ).rejects.toBeInstanceOf(TerminalJobError);
  });
});

describe("Cron Authentication, Serverless Conflict Detection, PEM Loader & HTTPS Email Fallback", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    resetEnvCache();
    vi.restoreAllMocks();
  });

  it("enforces strict CRON_SECRET verification on /api/cron/reconcile", () => {
    const unconfigured = verifyCronAuthorization("Bearer abc", "");
    expect(unconfigured.ok).toBe(false);
    if (!unconfigured.ok) expect(unconfigured.status).toBe(503);

    const missing = verifyCronAuthorization(null, "super-secret-cron-token-123456");
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.status).toBe(401);

    const wrong = verifyCronAuthorization("Bearer wrong-secret-value-123456", "super-secret-cron-token-123456");
    expect(wrong.ok).toBe(false);
    if (!wrong.ok) expect(wrong.status).toBe(401);

    const valid = verifyCronAuthorization("Bearer super-secret-cron-token-123456", "super-secret-cron-token-123456");
    expect(valid.ok).toBe(true);
  });

  it("never enables local git CLI simulation on Vercel runtime", () => {
    process.env.VERCEL = "1";
    process.env.JOB_PROCESSOR = "vercel";
    resetEnvCache();
    expect(isLocalGitSimulationAllowed()).toBe(false);
    expect(isLocalGitSimulationAllowed(true)).toBe(false);
  });

  it("handles all GitHub mergeability states deterministically without inventing filenames", () => {
    expect(
      evaluateGitHubMergeability({
        mergeable: null,
        mergeableState: "unknown",
        draft: false,
        sourceBranch: "feat/a",
        destinationBranch: "main",
        attemptNumber: 1,
      })
    ).toMatchObject({ state: "ANALYSIS_PENDING", shouldRetry: true });

    expect(
      evaluateGitHubMergeability({
        mergeable: null,
        mergeableState: "unknown",
        draft: false,
        sourceBranch: "feat/a",
        destinationBranch: "main",
        attemptNumber: 4,
      })
    ).toMatchObject({ state: "ANALYSIS_UNAVAILABLE", shouldRetry: false });

    expect(
      evaluateGitHubMergeability({
        mergeable: false,
        mergeableState: "dirty",
        draft: false,
        sourceBranch: "feat/a",
        destinationBranch: "main",
      })
    ).toMatchObject({ state: "CONFLICT_DETECTED", shouldRetry: false });

    expect(
      evaluateGitHubMergeability({
        mergeable: true,
        mergeableState: "draft",
        draft: true,
        sourceBranch: "feat/a",
        destinationBranch: "main",
      })
    ).toMatchObject({ state: "NO_CONFLICT", shouldRetry: false });

    expect(
      evaluateGitHubMergeability({
        mergeable: true,
        mergeableState: "unstable",
        draft: false,
        sourceBranch: "feat/a",
        destinationBranch: "main",
      }).diagnostics
    ).toContain("unstable");

    expect(
      evaluateGitHubMergeability({
        mergeable: true,
        mergeableState: "blocked",
        draft: false,
        sourceBranch: "feat/a",
        destinationBranch: "main",
      }).diagnostics
    ).toContain("blocked");
  });

  it("normalizes raw multiline, escaped-newline, and base64-encoded PEM private keys", () => {
    const rawPem = "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----";
    const escapedPem = "-----BEGIN RSA PRIVATE KEY-----\\nMIIEowIBAAKCAQEA\\n-----END RSA PRIVATE KEY-----";
    const b64Pem = Buffer.from(rawPem, "utf8").toString("base64");

    expect(normalizePrivateKeyPem(rawPem)).toBe(rawPem);
    expect(normalizePrivateKeyPem(escapedPem)).toBe(rawPem);
    expect(normalizePrivateKeyPem(b64Pem)).toBe(rawPem);
  });

  it("sends email via optional HTTPS email provider fallback when configured", async () => {
    process.env.EMAIL_HTTP_PROVIDER_URL = "https://api.resend.com/emails";
    process.env.EMAIL_HTTP_PROVIDER_API_KEY = "re_test_key_123";
    resetEnvCache();

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ id: "email_http_999" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );

    const res = await sendViaHttpEmailProvider({
      from: "Kaishi AI DevOps <noreply@example.com>",
      to: "dev@example.com",
      subject: "Test",
      html: "<p>Hello</p>",
      text: "Hello",
    });

    expect(res.messageId).toBe("email_http_999");
    expect(fetchSpy).toHaveBeenCalledWith(
      "https://api.resend.com/emails",
      expect.objectContaining({ method: "POST" })
    );
  });

  it("ships a valid Hobby-compatible vercel.json with daily Cron and valid function routes", () => {
    const root = process.cwd();
    const vercelJsonPath = path.join(root, "vercel.json");
    expect(fs.existsSync(vercelJsonPath)).toBe(true);

    const cfg = JSON.parse(fs.readFileSync(vercelJsonPath, "utf8")) as {
      functions: Record<string, { maxDuration?: number }>;
      crons: Array<{ path: string; schedule: string }>;
    };

    for (const [routePath, fnCfg] of Object.entries(cfg.functions)) {
      expect(fs.existsSync(path.join(root, routePath))).toBe(true);
      expect(fnCfg.maxDuration).toBeGreaterThanOrEqual(30);
    }

    expect(cfg.crons).toEqual([
      {
        path: "/api/cron/reconcile",
        schedule: "0 3 * * *",
      },
    ]);
  });
});
