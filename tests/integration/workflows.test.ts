import { describe, it, expect, vi, beforeEach } from "vitest";
import { computeBackoffMs } from "@/lib/queue/job-queue";
import { renderNotificationEmail } from "@/modules/email/email.service";
import { formatPRSummaryComment } from "@/modules/github/feedback.service";
import type { IPullRequest } from "@/models";

describe("Queue Backoff, Email Templates & Bot Comment Formatting", () => {
  it("computes bounded exponential backoff for retries", () => {
    const b1 = computeBackoffMs(1, 5000, 60_000);
    const b2 = computeBackoffMs(2, 5000, 60_000);
    const b5 = computeBackoffMs(5, 5000, 60_000);
    expect(b1).toBeGreaterThanOrEqual(5000);
    expect(b2).toBeGreaterThanOrEqual(10000);
    expect(b5).toBeLessThanOrEqual(63_000);
  });

  it("renders developer conflict email without confidential code snippets", () => {
    const rendered = renderNotificationEmail({
      templateType: "MERGE_CONFLICT",
      developerName: "Kenji Sato",
      repositoryName: "mpolee-backend",
      prNumber: 128,
      sourceBranch: "feature/user-auth",
      destinationBranch: "main",
      prUrl: "https://github.com/org/mpolee-backend/pull/128",
      dashboardUrl: "https://devops.kaishi.dev/pull-requests/128",
      conflictingFiles: ["src/modules/auth/auth.service.ts"],
      detectedAt: "2026-12-01T12:00:00.000Z",
    });

    expect(rendered.subject).toBe(
      "[Action Required] Merge Conflict Detected — mpolee-backend PR #128"
    );
    expect(rendered.html).toContain("src/modules/auth/auth.service.ts");
    expect(rendered.html).toContain("Confidential source code is intentionally omitted");
  });

  it("renders AI_REVIEW_REPORT email with score, conflict guidance, and what-to-fix recommendations", () => {
    const rendered = renderNotificationEmail({
      templateType: "AI_REVIEW_REPORT",
      developerName: "Vishan",
      repositoryName: "kaishi-admin",
      prNumber: 2,
      sourceBranch: "dev-vish-v6",
      destinationBranch: "production",
      prUrl: "https://github.com/kvsh2003/kaishi-admin/pull/2",
      dashboardUrl: "http://localhost:3000/pull-requests/2",
      conflictingFiles: ["src/lib/cloudinary.ts"],
      aiReview: {
        summary: "Detected conflict in Cloudinary config and missing env fallback.",
        riskLevel: "MEDIUM",
        reviewScore: 76,
        conflictExplanation: "Reconcile the Cloudinary config block in src/lib/cloudinary.ts against production.",
        findings: [
          {
            severity: "HIGH",
            category: "ERROR_HANDLING",
            file: "src/lib/cloudinary.ts",
            line: 14,
            title: "Missing env validation before Cloudinary init",
            recommendation: "Validate CLOUDINARY_CLOUD_NAME before calling cloudinary.config().",
          },
        ],
      },
      detectedAt: "2026-12-01T21:00:00.000Z",
    });

    expect(rendered.subject).toBe("[AI Review] Code Review & Fixes — kaishi-admin PR #2");
    expect(rendered.html).toContain("Score: 76/100");
    expect(rendered.html).toContain("src/lib/cloudinary.ts");
    expect(rendered.html).toContain("Missing env validation before Cloudinary init");
    expect(rendered.html).toContain("Validate CLOUDINARY_CLOUD_NAME before calling cloudinary.config()");
    expect(rendered.text).toContain("What to Fix:");
  });

  it("formats a single updateable bot summary comment with marker and real PR data", () => {
    const pr = {
      prNumber: 128,
      headSha: "a1b2c3d4e5f6",
      sourceBranch: "feature/user-auth",
      destinationBranch: "main",
      conflictState: "RESOLUTION_REQUIRED",
      ciStatus: "PASSED",
      securityStatus: "FINDINGS_DETECTED",
      approvalsCount: 0,
      changesRequestedCount: 0,
      aiReviewStatus: "COMPLETED",
    } as unknown as IPullRequest;

    const md = formatPRSummaryComment({
      repoName: "mpolee-backend",
      pr,
      conflictingFiles: ["src/modules/auth/auth.service.ts"],
      deterministicSecurityCount: 1,
      aiSummary: "Needs conflict resolution.",
      aiScore: 78,
      aiRiskLevel: "MEDIUM",
      aiFindingsCount: 2,
      evaluation: {
        eligible: false,
        finalStatus: "MERGE_BLOCKED",
        reasons: ["Conflict status is 'RESOLUTION_REQUIRED' — clean mergeability required."],
        checks: {
          prOpen: true,
          notDraft: true,
          repoAuthorized: true,
          branchAllowed: true,
          headShaCurrent: true,
          noConflicts: false,
          ciPassed: true,
          approvalsMet: false,
          noBlockingReviews: true,
          securityPassed: false,
          aiReviewPassed: true,
          autoMergeEnabled: false,
          killSwitchOff: true,
        },
        policyVersion: 1,
      },
      dashboardUrl: "http://localhost:3000/pull-requests/pr128",
    });

    expect(md).toContain("<!-- kaishi-ai-devops:pr-review-summary -->");
    expect(md).toContain("mpolee-backend");
    expect(md).toContain("Merge Blocked");
    expect(md).toContain("src/modules/auth/auth.service.ts");
  });
});

// Mocked integration tests for stale lease recovery, duplicate job idempotency, and email unavailable fallback
const mockFindJobs = vi.fn();
const mockUpdateJob = vi.fn();
const mockCreateJob = vi.fn();
const mockFindOneJob = vi.fn();

vi.mock("@/models/BackgroundJob", () => ({
  BackgroundJobModel: {
    find: (...args: unknown[]) => ({ limit: () => mockFindJobs(...args) }),
    updateOne: (...args: unknown[]) => mockUpdateJob(...args),
    create: (...args: unknown[]) => mockCreateJob(...args),
    findOne: (...args: unknown[]) => mockFindOneJob(...args),
  },
}));

describe("Durable MongoDB Job Queue Recovery & Idempotency", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("prevents duplicate merge jobs with identical idempotencyKey", async () => {
    const { enqueueJob } = await import("@/lib/queue/job-queue");
    mockCreateJob.mockRejectedValueOnce({ code: 11000 });
    mockFindOneJob.mockResolvedValueOnce({
      _id: "existing-merge-job",
      idempotencyKey: "auto-merge:1:128:abc:v1",
      status: "PENDING",
    });

    const res = await enqueueJob({
      type: "AUTO_MERGE",
      idempotencyKey: "auto-merge:1:128:abc:v1",
      payload: { pullRequestId: "128" },
    });

    expect(res.created).toBe(false);
    expect(res.job._id).toBe("existing-merge-job");
  });

  it("recovers expired worker leases and moves exhausted jobs to DEAD_LETTER", async () => {
    const prevProcessor = process.env.JOB_PROCESSOR;
    process.env.JOB_PROCESSOR = "mongo_worker";
    const { resetEnvCache } = await import("@/config/env");
    resetEnvCache();
    try {
      const { recoverStaleJobs } = await import("@/lib/queue/job-queue");
      mockFindJobs.mockResolvedValueOnce([
        { _id: "job-retryable", attempts: 2, maxAttempts: 5 },
        { _id: "job-exhausted", attempts: 5, maxAttempts: 5 },
      ]);
      mockUpdateJob.mockResolvedValue({ modifiedCount: 1 });

      const count = await recoverStaleJobs();
      expect(count).toBe(2);
      expect(mockUpdateJob).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ _id: "job-retryable" }),
        expect.objectContaining({ $set: expect.objectContaining({ status: "PENDING" }) })
      );
      expect(mockUpdateJob).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ _id: "job-exhausted" }),
        expect.objectContaining({ $set: expect.objectContaining({ status: "DEAD_LETTER" }) })
      );
    } finally {
      process.env.JOB_PROCESSOR = prevProcessor;
      resetEnvCache();
    }
  });
});

