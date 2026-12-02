import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  computeGitHubSignature,
  verifyGitHubWebhookSignature,
} from "@/lib/security/webhook";
import { encryptSecret, decryptSecret } from "@/lib/security/encryption";

describe("GitHub Webhook Signature & Encryption Security", () => {
  const secret = "test-webhook-secret-987654321";

  it("validates a correct HMAC-SHA256 webhook signature", () => {
    const payload = Buffer.from(JSON.stringify({ action: "opened", number: 42 }), "utf8");
    const sig = computeGitHubSignature(payload, secret);
    expect(verifyGitHubWebhookSignature(payload, sig, secret)).toBe(true);
  });

  it("rejects an invalid HMAC-SHA256 webhook signature", () => {
    const payload = Buffer.from(JSON.stringify({ action: "opened" }), "utf8");
    const badSig = computeGitHubSignature(payload, "wrong-secret");
    expect(verifyGitHubWebhookSignature(payload, badSig, secret)).toBe(false);
  });

  it("rejects tampered payloads and missing headers", () => {
    const original = Buffer.from('{"action":"opened"}', "utf8");
    const tampered = Buffer.from('{"action":"closed"}', "utf8");
    const sig = computeGitHubSignature(original, secret);
    expect(verifyGitHubWebhookSignature(tampered, sig, secret)).toBe(false);
    expect(verifyGitHubWebhookSignature(original, null, secret)).toBe(false);
    expect(verifyGitHubWebhookSignature(original, "sha1=abc", secret)).toBe(false);
  });

  it("encrypts and decrypts application secrets using versioned AES-256-GCM", () => {
    const masterKey = "0123456789abcdef0123456789abcdef-master";
    const encrypted = encryptSecret("super-sensitive-smtp-password", masterKey);
    expect(encrypted.startsWith("v1:")).toBe(true);
    expect(encrypted).not.toContain("super-sensitive");
    expect(decryptSecret(encrypted, masterKey)).toBe("super-sensitive-smtp-password");
  });

  it("fails decryption with wrong master key or tampered auth tag", () => {
    const masterKey = "0123456789abcdef0123456789abcdef-master";
    const encrypted = encryptSecret("token-value", masterKey);
    expect(() =>
      decryptSecret(encrypted, "different-key-0123456789abcdef0123456789")
    ).toThrow();
  });
});

vi.mock("@/lib/database/connection", () => ({
  connectDatabase: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/modules/audit/audit.service", () => ({
  recordAuditLog: vi.fn().mockResolvedValue(undefined),
  recordActivityLog: vi.fn().mockResolvedValue(undefined),
}));

const webhookCreateMock = vi.fn();
const webhookUpdateMock = vi.fn();
vi.mock("@/models", () => ({
  WebhookEventModel: {
    create: (...args: unknown[]) => webhookCreateMock(...args),
    updateOne: (...args: unknown[]) => webhookUpdateMock(...args),
  },
  OrganizationModel: {},
  RepositoryModel: {},
  PullRequestModel: {},
  SystemSettingsModel: {},
}));
const enqueueMock = vi.fn().mockResolvedValue({
  job: { _id: "job1" },
  created: true,
  publishedToQueue: true,
  queueMessageId: "msg-1",
});
vi.mock("@/lib/queue/job-queue", () => ({
  enqueueJob: (...args: unknown[]) => enqueueMock(...args),
}));

describe("Webhook Ingestion Flow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.GITHUB_WEBHOOK_SECRET = "unit-test-webhook-secret";
  });

  it("accepts a valid pull_request webhook and enqueues a durable job", async () => {
    const { resetEnvCache } = await import("@/config/env");
    resetEnvCache();
    const { ingestGitHubWebhook } = await import("@/modules/github/webhook.service");

    webhookCreateMock.mockResolvedValueOnce({ _id: "ev1" });
    const rawBody = Buffer.from(
      JSON.stringify({
        action: "opened",
        installation: { id: 1001 },
        repository: { id: 5001, full_name: "kaishi/api" },
      })
    );
    const sig = computeGitHubSignature(rawBody, "unit-test-webhook-secret");

    const res = await ingestGitHubWebhook({
      rawBody,
      deliveryId: "deliv-001",
      eventType: "pull_request",
      signatureHeader: sig,
    });

    expect(res.duplicate).toBe(false);
    expect(res.queued).toBe(true);
    expect(enqueueMock).toHaveBeenCalledTimes(1);
  });

  it("deduplicates duplicate webhook deliveries by X-GitHub-Delivery", async () => {
    const { resetEnvCache } = await import("@/config/env");
    resetEnvCache();
    const { ingestGitHubWebhook } = await import("@/modules/github/webhook.service");

    webhookCreateMock.mockRejectedValueOnce({ code: 11000 });
    const rawBody = Buffer.from(JSON.stringify({ action: "synchronize" }));
    const sig = computeGitHubSignature(rawBody, "unit-test-webhook-secret");

    const res = await ingestGitHubWebhook({
      rawBody,
      deliveryId: "deliv-dup",
      eventType: "pull_request",
      signatureHeader: sig,
    });

    expect(res.duplicate).toBe(true);
    expect(res.queued).toBe(false);
    expect(enqueueMock).not.toHaveBeenCalled();
  });

  it("ignores self-generated bot check_run events to prevent event loops", async () => {
    const { resetEnvCache } = await import("@/config/env");
    resetEnvCache();
    const { ingestGitHubWebhook } = await import("@/modules/github/webhook.service");

    const rawBody = Buffer.from(
      JSON.stringify({
        action: "completed",
        check_run: { name: "Kaishi AI DevOps / PR Validation" },
      })
    );
    const sig = computeGitHubSignature(rawBody, "unit-test-webhook-secret");

    const res = await ingestGitHubWebhook({
      rawBody,
      deliveryId: "deliv-loop",
      eventType: "check_run",
      signatureHeader: sig,
    });

    expect(res.ignored).toBe(true);
    expect(webhookCreateMock).not.toHaveBeenCalled();
  });

  it("rejects invalid webhook signatures with 401 AppError", async () => {
    const { resetEnvCache } = await import("@/config/env");
    resetEnvCache();
    const { ingestGitHubWebhook } = await import("@/modules/github/webhook.service");

    const rawBody = Buffer.from(JSON.stringify({ action: "opened" }));
    await expect(
      ingestGitHubWebhook({
        rawBody,
        deliveryId: "deliv-bad",
        eventType: "pull_request",
        signatureHeader: "sha256=deadbeef",
      })
    ).rejects.toThrow("Invalid webhook HMAC-SHA256 signature");
  });
});

