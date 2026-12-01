import crypto from "crypto";

export const SUPPORTED_GITHUB_EVENTS = new Set([
  "pull_request",
  "pull_request_review",
  "push",
  "check_run",
  "check_suite",
  "status",
  "workflow_run",
  "installation",
  "installation_repositories",
  "repository",
  "merge_group",
  "ping",
]);

export const MAX_WEBHOOK_BODY_BYTES = 5 * 1024 * 1024; // 5 MiB

export function computeGitHubSignature(rawBody: Buffer | string, secret: string): string {
  const hmac = crypto.createHmac("sha256", secret);
  hmac.update(rawBody);
  return `sha256=${hmac.digest("hex")}`;
}

export function verifyGitHubWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string | null | undefined,
  secret: string
): boolean {
  if (!secret || !signatureHeader) {
    return false;
  }
  if (!signatureHeader.startsWith("sha256=")) {
    return false;
  }
  const expected = computeGitHubSignature(rawBody, secret);
  const expectedBuf = Buffer.from(expected, "utf8");
  const actualBuf = Buffer.from(signatureHeader, "utf8");
  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export function sanitizeWebhookPayload(payload: Record<string, unknown>): Record<string, unknown> {
  const clone = structuredClone(payload);
  // Strip any oversized or unnecessary nested fields while keeping essential metadata
  if ("commits" in clone && Array.isArray(clone.commits) && clone.commits.length > 50) {
    clone.commits = clone.commits.slice(0, 50);
  }
  return clone;
}

