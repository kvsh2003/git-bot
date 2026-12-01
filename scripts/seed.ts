import { loadProjectEnv } from "../src/config/load-env";
loadProjectEnv();

import { connectDatabase, disconnectDatabase } from "../src/lib/database/connection";
import {
  ActivityLogModel,
  AIReviewModel,
  AIUsageModel,
  AutomationRuleModel,
  ConflictReportModel,
  DeveloperModel,
  OrganizationModel,
  PullRequestModel,
  RepositoryModel,
  SecurityFindingModel,
  SystemSettingsModel,
} from "../src/models";

async function main() {
  if (process.env.ALLOW_DEV_SEED !== "true") {
    console.error(
      "Refusing to seed demo data without explicit opt-in. Set ALLOW_DEV_SEED=true in development only."
    );
    process.exit(1);
  }
  if (process.env.NODE_ENV === "production") {
    console.error("Demo seeding is strictly forbidden in production.");
    process.exit(1);
  }

  await connectDatabase();

  await SystemSettingsModel.findOneAndUpdate(
    { key: "global" },
    {
      $setOnInsert: {
        key: "global",
        globalAutomationEnabled: true,
        emergencyKillSwitch: false,
        defaultTimezone: "Asia/Tokyo",
      },
    },
    { upsert: true }
  );

  const org = await OrganizationModel.findOneAndUpdate(
    { githubOrgId: 990001 },
    {
      $set: {
        name: "Kaishi Innovations (Dev Seed)",
        slug: "kaishi-innovations-dev",
        githubLogin: "kaishi-innovations-dev",
        accountType: "Organization",
        installationIds: [550001],
        status: "ACTIVE",
        lastSyncedAt: new Date(),
      },
    },
    { upsert: true, returnDocument: "after" }
  );

  const repo = await RepositoryModel.findOneAndUpdate(
    { githubRepoId: 880001 },
    {
      $set: {
        organizationId: org._id,
        installationId: 550001,
        name: "kaishi-core-api",
        fullName: "kaishi-innovations-dev/kaishi-core-api",
        ownerLogin: "kaishi-innovations-dev",
        htmlUrl: "https://github.com/kaishi-innovations-dev/kaishi-core-api",
        visibility: "private",
        defaultBranch: "main",
        language: "TypeScript",
        technologyStack: "Node.js / TypeScript",
        authorized: true,
        automationMode: "AI_REVIEW_MANUAL_MERGE",
        policyOnboardingStatus: "CONFIGURED",
        requiredChecks: ["build", "test"],
        allowedDestinationBranches: ["main"],
        openPrCount: 1,
        activeConflictCount: 1,
        lastActivityAt: new Date(),
      },
    },
    { upsert: true, returnDocument: "after" }
  );

  await AutomationRuleModel.findOneAndUpdate(
    { name: "Default Production Protection", scope: "GLOBAL" },
    {
      $set: {
        enabled: true,
        automationMode: "MONITORING_ONLY",
        allowedDestinationBranches: ["main"],
        requiredChecks: ["build", "test"],
        requiredApprovals: 1,
        requireAiReview: false,
        blockOnSecuritySeverity: "HIGH",
        allowedMergeMethods: ["squash"],
        autoMergeApprovedByAdmin: false,
      },
    },
    { upsert: true }
  );

  const pr = await PullRequestModel.findOneAndUpdate(
    { githubRepoId: 880001, prNumber: 128 },
    {
      $set: {
        organizationId: org._id,
        repositoryId: repo._id,
        installationId: 550001,
        githubPrId: 770128,
        title: "feat(auth): harden OAuth session validation",
        state: "open",
        draft: false,
        htmlUrl: "https://github.com/kaishi-innovations-dev/kaishi-core-api/pull/128",
        authorUsername: "dev-kenji",
        authorGithubUserId: "123456",
        sourceBranch: "feature/user-auth",
        destinationBranch: "main",
        headSha: "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0",
        baseSha: "0f9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a2f1e",
        commitCount: 3,
        additions: 142,
        deletions: 28,
        changedFilesCount: 2,
        changedFiles: [
          { filename: "src/modules/auth/auth.service.ts", status: "modified", additions: 110, deletions: 20, changes: 130 },
          { filename: "src/modules/users/user.service.ts", status: "modified", additions: 32, deletions: 8, changes: 40 },
        ],
        mergeable: false,
        mergeableState: "dirty",
        conflictState: "RESOLUTION_REQUIRED",
        ciStatus: "PASSED",
        approvalsCount: 0,
        changesRequestedCount: 0,
        reviewStatus: "PENDING",
        aiReviewStatus: "COMPLETED",
        securityStatus: "FINDINGS_DETECTED",
        mergeEligibility: "BLOCKED",
        mergeBlockReasons: [
          "Conflict status is 'RESOLUTION_REQUIRED' — clean mergeability required.",
          "Requires at least 1 human approval(s); currently has 0.",
        ],
      },
    },
    { upsert: true, returnDocument: "after" }
  );

  await DeveloperModel.findOneAndUpdate(
    { organizationId: org._id, githubUsername: "dev-kenji" },
    {
      $set: {
        name: "Kenji Sato",
        verifiedEmail: "kenji@example.com",
        emailVerified: true,
        emailSource: "ADMIN_MAPPING",
        repositoryIds: [repo._id],
      },
    },
    { upsert: true }
  );

  await ConflictReportModel.create({
    organizationId: org._id,
    repositoryId: repo._id,
    pullRequestId: pr._id,
    prNumber: 128,
    headSha: pr.headSha,
    baseSha: pr.baseSha,
    sourceBranch: pr.sourceBranch,
    destinationBranch: pr.destinationBranch,
    state: "RESOLUTION_REQUIRED",
    githubMergeable: false,
    githubMergeableState: "dirty",
    deepAnalysisAttempted: true,
    deepAnalysisSucceeded: true,
    conflictingFiles: [
      { path: "src/modules/auth/auth.service.ts", conflictType: "CONTENT", sectionsCount: 2 },
      { path: "src/modules/users/user.service.ts", conflictType: "CONTENT", sectionsCount: 1 },
    ],
    diagnostics: "Isolated merge simulation identified 2 conflicting file(s).",
    suggestedResolution: "Merge origin/main into feature/user-auth and resolve the conflicting blocks.",
  });

  await AIReviewModel.create({
    organizationId: org._id,
    repositoryId: repo._id,
    pullRequestId: pr._id,
    prNumber: 128,
    headSha: pr.headSha,
    baseSha: pr.baseSha,
    modelName: "gemini-2.5-flash",
    status: "COMPLETED",
    summary: "Auth session hardening looks solid overall; resolve conflict in auth.service.ts and add null check on session token.",
    riskLevel: "MEDIUM",
    reviewScore: 82,
    findings: [
      {
        severity: "MEDIUM",
        category: "ERROR_HANDLING",
        file: "src/modules/auth/auth.service.ts",
        line: 48,
        title: "Missing null guard on rotated refresh token",
        description: "If token rotation returns null, subsequent dereference throws TypeError.",
        recommendation: "Guard against null token and return 401 UNAUTHORIZED.",
        suggestedCode: "if (!rotated) throw new AppError(401, 'INVALID_SESSION', 'Session expired');",
        confidence: 0.91,
        validLocation: true,
      },
    ],
    recommendedAction: "MANUAL_REVIEW",
    inputTokens: 1850,
    outputTokens: 320,
    totalTokens: 2170,
    estimatedCostUsd: 0.0005,
    latencyMs: 1420,
  });

  await AIUsageModel.create({
    organizationId: org._id,
    repositoryId: repo._id,
    pullRequestId: pr._id,
    modelName: "gemini-2.5-flash",
    inputTokens: 1850,
    outputTokens: 320,
    totalTokens: 2170,
    estimatedCostUsd: 0.0005,
    latencyMs: 1420,
    outcome: "SUCCESS",
    dateBucket: new Date().toISOString().slice(0, 10),
  });

  await SecurityFindingModel.create({
    organizationId: org._id,
    repositoryId: repo._id,
    pullRequestId: pr._id,
    prNumber: 128,
    headSha: pr.headSha,
    source: "DETERMINISTIC_STATIC_RULE",
    ruleId: "UNSAFE_EVAL",
    findingType: "VULNERABILITY",
    severity: "HIGH",
    title: "Dynamic Code Evaluation Detected (Dev Seed Example)",
    description: "Seeded demonstration finding to verify Security Center triage workflow.",
    file: "src/modules/auth/auth.service.ts",
    line: 84,
    recommendation: "Replace dynamic evaluation with explicit parser.",
    remediationStatus: "OPEN",
  });

  await ActivityLogModel.create({
    organizationId: org._id,
    repositoryId: repo._id,
    pullRequestId: pr._id,
    category: "SYSTEM",
    severity: "INFO",
    title: "Development Seed Completed",
    description: "Explicitly seeded sample organization, repository, PR #128, conflict, and AI review.",
  });

  console.log("Development seed completed successfully.");
  await disconnectDatabase();
}

main().catch(async (err) => {
  console.error("Seed failed:", err);
  await disconnectDatabase().catch(() => {});
  process.exit(1);
});

