import mongoose from "mongoose";
import { connectDatabase } from "@/lib/database/connection";
import { getEnv } from "@/config/env";
import { getInstallationOctokit } from "@/lib/github/app";
import {
  AutomationRuleModel,
  MergeRecordModel,
  PullRequestModel,
  RepositoryModel,
  SecurityFindingModel,
  SystemSettingsModel,
  type IAutomationRule,
} from "@/models";
import { evaluateMergePolicy } from "./policy.engine";
import { publishGitHubPRFeedback } from "@/modules/github/feedback.service";
import { enqueueJob } from "@/lib/queue/job-queue";
import { recordActivityLog, recordAuditLog } from "@/modules/audit/audit.service";
import type { MergeMethod } from "@/constants";
import type { PolicyEvaluationOutcome } from "@/types";
import { logger } from "@/lib/logger";

export async function resolveEffectivePolicy(
  repositoryId: mongoose.Types.ObjectId,
  organizationId: mongoose.Types.ObjectId
): Promise<IAutomationRule | null> {
  const [repoRule, orgRule, globalRule] = await Promise.all([
    AutomationRuleModel.findOne({ scope: "REPOSITORY", repositoryId, enabled: true }).sort({ updatedAt: -1 }),
    AutomationRuleModel.findOne({ scope: "ORGANIZATION", organizationId, enabled: true }).sort({ updatedAt: -1 }),
    AutomationRuleModel.findOne({ scope: "GLOBAL", enabled: true }).sort({ updatedAt: -1 }),
  ]);
  return repoRule || orgRule || globalRule || null;
}

export async function evaluateAndPublishPullRequest(
  pullRequestId: string
): Promise<PolicyEvaluationOutcome | null> {
  await connectDatabase();
  const env = getEnv();

  const pr = await PullRequestModel.findById(pullRequestId);
  if (!pr || pr.state !== "open") return null;

  const repo = await RepositoryModel.findById(pr.repositoryId);
  if (!repo) return null;

  const [policyRule, settings, openFindings] = await Promise.all([
    resolveEffectivePolicy(repo._id, repo.organizationId),
    SystemSettingsModel.findOne({ key: "global" }),
    SecurityFindingModel.find({
      pullRequestId: pr._id,
      headSha: pr.headSha,
      remediationStatus: "OPEN",
    }).lean(),
  ]);

  const evaluation = evaluateMergePolicy({
    pr: {
      state: pr.state,
      draft: pr.draft,
      destinationBranch: pr.destinationBranch,
      headSha: pr.headSha,
      conflictState: pr.conflictState,
      ciStatus: pr.ciStatus,
      approvalsCount: pr.approvalsCount,
      changesRequestedCount: pr.changesRequestedCount,
      aiReviewStatus: pr.aiReviewStatus,
      changedFilesCount: pr.changedFilesCount,
      additions: pr.additions,
      deletions: pr.deletions,
    },
    repository: {
      authorized: repo.authorized,
      automationMode: repo.automationMode,
      automationPaused: repo.automationPaused,
      allowedDestinationBranches: repo.allowedDestinationBranches,
      requiredChecks: repo.requiredChecks,
    },
    policy: {
      enabled: policyRule?.enabled ?? true,
      version: policyRule?.version ?? 1,
      requiredApprovals: policyRule?.requiredApprovals ?? 1,
      requireAiReview: policyRule?.requireAiReview ?? false,
      blockOnSecuritySeverity: policyRule?.blockOnSecuritySeverity ?? "HIGH",
      maxPrChangedFiles: policyRule?.maxPrChangedFiles ?? 100,
      maxPrChangedLines: policyRule?.maxPrChangedLines ?? 2500,
      autoMergeApprovedByAdmin: policyRule?.autoMergeApprovedByAdmin ?? false,
      allowedDestinationBranches: policyRule?.allowedDestinationBranches ?? ["main"],
      requiredChecks: policyRule?.requiredChecks ?? [],
    },
    openSecurityFindings: openFindings.map((f) => ({
      severity: f.severity,
      source: f.source,
    })),
    system: {
      globalAutomationEnabled: settings?.globalAutomationEnabled ?? true,
      emergencyKillSwitch:
        (settings?.emergencyKillSwitch ?? false) || env.AUTOMATION_KILL_SWITCH,
      autoMergeGlobalEnabled:
        (settings?.autoMergeGlobalEnabled ?? false) && env.AUTO_MERGE_ENABLED,
    },
  });

  await PullRequestModel.updateOne(
    { _id: pr._id },
    {
      $set: {
        mergeEligibility:
          evaluation.finalStatus === "ELIGIBLE_FOR_MERGE"
            ? "ELIGIBLE"
            : evaluation.finalStatus === "MONITORING_ONLY"
              ? "MONITORING_ONLY"
              : "BLOCKED",
        mergeBlockReasons: evaluation.reasons,
        policyVersionEvaluated: evaluation.policyVersion,
      },
    }
  );

  // Publish summary comment & Check Run to GitHub
  await publishGitHubPRFeedback({
    pullRequestId: pr._id.toString(),
    evaluation,
  });

  // Notify developer on CI failures or deterministic security findings
  if (pr.ciStatus === "FAILED") {
    await enqueueJob({
      type: "EMAIL_NOTIFICATION",
      idempotencyKey: `email:ci-fail:${pr._id.toString()}:${pr.headSha}`,
      organizationId: repo.organizationId,
      repositoryId: repo._id,
      pullRequestId: pr._id,
      payload: {
        pullRequestId: pr._id.toString(),
        templateType: "CI_FAILURE",
        headSha: pr.headSha,
      },
    });
  }

  if (!evaluation.checks.securityPassed) {
    await enqueueJob({
      type: "EMAIL_NOTIFICATION",
      idempotencyKey: `email:security:${pr._id.toString()}:${pr.headSha}`,
      organizationId: repo.organizationId,
      repositoryId: repo._id,
      pullRequestId: pr._id,
      payload: {
        pullRequestId: pr._id.toString(),
        templateType: "SECURITY_FINDINGS",
        headSha: pr.headSha,
      },
    });
  }

  if (evaluation.eligible && evaluation.checks.autoMergeEnabled) {
    // Enqueue idempotent AUTO_MERGE job keyed on PR + headSha + policyVersion
    await enqueueJob({
      type: "AUTO_MERGE",
      idempotencyKey: `auto-merge:${repo.githubRepoId}:${pr.prNumber}:${pr.headSha}:v${evaluation.policyVersion}`,
      lockKey: `pr:${repo.githubRepoId}:${pr.prNumber}`,
      priority: 90,
      organizationId: repo.organizationId,
      repositoryId: repo._id,
      pullRequestId: pr._id,
      payload: {
        pullRequestId: pr._id.toString(),
        expectedHeadSha: pr.headSha,
        policyRuleId: policyRule?._id?.toString(),
        policyVersion: evaluation.policyVersion,
      },
    });
  } else if (evaluation.eligible) {
    await enqueueJob({
      type: "EMAIL_NOTIFICATION",
      idempotencyKey: `email:eligible:${pr._id.toString()}:${pr.headSha}`,
      organizationId: repo.organizationId,
      repositoryId: repo._id,
      pullRequestId: pr._id,
      payload: {
        pullRequestId: pr._id.toString(),
        templateType: "MERGE_ELIGIBLE",
        headSha: pr.headSha,
      },
    });
  }

  return evaluation;
}

export async function executeSafeMerge(input: {
  pullRequestId: string;
  expectedHeadSha: string;
  triggeredBy: "AUTO_MERGE_ENGINE" | "MANUAL_DASHBOARD";
  actorId?: string;
  methodOverride?: MergeMethod;
}): Promise<{
  merged: boolean;
  status: "SUCCESS" | "FAILED" | "REJECTED_BY_POLICY" | "QUEUED_NATIVE";
  mergeCommitSha?: string;
  error?: string;
}> {
  await connectDatabase();
  const env = getEnv();

  const pr = await PullRequestModel.findById(input.pullRequestId);
  if (!pr) {
    return { merged: false, status: "FAILED", error: "Pull Request not found" };
  }

  const repo = await RepositoryModel.findById(pr.repositoryId);
  if (!repo || !repo.authorized) {
    return { merged: false, status: "REJECTED_BY_POLICY", error: "Repository not authorized" };
  }

  const [settings, policyRule, openFindings] = await Promise.all([
    SystemSettingsModel.findOne({ key: "global" }),
    resolveEffectivePolicy(repo._id, repo.organizationId),
    SecurityFindingModel.find({
      pullRequestId: pr._id,
      headSha: input.expectedHeadSha,
      remediationStatus: "OPEN",
    }).lean(),
  ]);

  // 1. Fetch fresh GitHub PR data immediately before merging
  const octokit = await getInstallationOctokit(repo.installationId);
  const [owner, repoName] = repo.fullName.split("/");
  const { data: freshPr } = await octokit.pulls.get({
    owner,
    repo: repoName,
    pull_number: pr.prNumber,
  });

  // 2. Verify head SHA has not moved since review!
  if (freshPr.head.sha !== input.expectedHeadSha) {
    const errMsg = `Head commit SHA changed before merge (expected ${input.expectedHeadSha}, found ${freshPr.head.sha}). Merge aborted.`;
    await MergeRecordModel.create({
      organizationId: repo.organizationId,
      repositoryId: repo._id,
      pullRequestId: pr._id,
      prNumber: pr.prNumber,
      expectedHeadSha: input.expectedHeadSha,
      mergeMethod: input.methodOverride || policyRule?.allowedMergeMethods?.[0] || "squash",
      triggeredBy: input.triggeredBy,
      actorId: input.actorId ? new mongoose.Types.ObjectId(input.actorId) : undefined,
      policyRuleId: policyRule?._id,
      policyVersion: policyRule?.version ?? 1,
      status: "REJECTED_BY_POLICY",
      errorCode: "HEAD_SHA_MISMATCH",
      errorMessage: errMsg,
    });
    return { merged: false, status: "REJECTED_BY_POLICY", error: errMsg };
  }

  // 3. Re-evaluate full policy against fresh state
  const evaluation = evaluateMergePolicy({
    pr: {
      state: freshPr.merged ? "merged" : freshPr.state === "closed" ? "closed" : "open",
      draft: Boolean(freshPr.draft),
      destinationBranch: freshPr.base.ref,
      headSha: freshPr.head.sha,
      reviewedHeadSha: input.expectedHeadSha,
      conflictState:
        freshPr.mergeable === true
          ? "NO_CONFLICT"
          : freshPr.mergeable === false
            ? "CONFLICT_DETECTED"
            : "ANALYSIS_UNAVAILABLE",
      ciStatus: pr.ciStatus,
      approvalsCount: pr.approvalsCount,
      changesRequestedCount: pr.changesRequestedCount,
      aiReviewStatus: pr.aiReviewStatus,
      changedFilesCount: freshPr.changed_files || pr.changedFilesCount,
      additions: freshPr.additions || pr.additions,
      deletions: freshPr.deletions || pr.deletions,
    },
    repository: {
      authorized: repo.authorized,
      automationMode: repo.automationMode,
      automationPaused: repo.automationPaused,
      allowedDestinationBranches: repo.allowedDestinationBranches,
      requiredChecks: repo.requiredChecks,
    },
    policy: {
      enabled: policyRule?.enabled ?? true,
      version: policyRule?.version ?? 1,
      requiredApprovals: policyRule?.requiredApprovals ?? 1,
      requireAiReview: policyRule?.requireAiReview ?? false,
      blockOnSecuritySeverity: policyRule?.blockOnSecuritySeverity ?? "HIGH",
      maxPrChangedFiles: policyRule?.maxPrChangedFiles ?? 100,
      maxPrChangedLines: policyRule?.maxPrChangedLines ?? 2500,
      autoMergeApprovedByAdmin: policyRule?.autoMergeApprovedByAdmin ?? false,
      allowedDestinationBranches: policyRule?.allowedDestinationBranches ?? ["main"],
      requiredChecks: policyRule?.requiredChecks ?? [],
    },
    openSecurityFindings: openFindings.map((f) => ({
      severity: f.severity,
      source: f.source,
    })),
    system: {
      globalAutomationEnabled: settings?.globalAutomationEnabled ?? true,
      emergencyKillSwitch:
        (settings?.emergencyKillSwitch ?? false) || env.AUTOMATION_KILL_SWITCH,
      autoMergeGlobalEnabled:
        (settings?.autoMergeGlobalEnabled ?? false) && env.AUTO_MERGE_ENABLED,
    },
  });

  const mergeMethod: MergeMethod =
    input.methodOverride || policyRule?.allowedMergeMethods?.[0] || "squash";

  const allowedForAuto =
    input.triggeredBy === "MANUAL_DASHBOARD"
      ? evaluation.eligible
      : evaluation.eligible && evaluation.checks.autoMergeEnabled;

  if (!allowedForAuto) {
    const errMsg = evaluation.reasons.join(" ") || "Auto-merge is not enabled or policy check failed.";
    await MergeRecordModel.create({
      organizationId: repo.organizationId,
      repositoryId: repo._id,
      pullRequestId: pr._id,
      prNumber: pr.prNumber,
      expectedHeadSha: input.expectedHeadSha,
      mergeMethod,
      triggeredBy: input.triggeredBy,
      actorId: input.actorId ? new mongoose.Types.ObjectId(input.actorId) : undefined,
      policyRuleId: policyRule?._id,
      policyVersion: evaluation.policyVersion,
      status: "REJECTED_BY_POLICY",
      errorCode: "POLICY_GATE_FAILED",
      errorMessage: errMsg,
    });
    return { merged: false, status: "REJECTED_BY_POLICY", error: errMsg };
  }

  // 4. Execute merge with strict expected SHA (never bypass branch protection)
  try {
    if (mergeMethod === "native_auto_merge") {
      // GitHub GraphQL enablePullRequestAutoMerge for server-enforced merge queues & branch protection
      await octokit.graphql(
        `mutation EnableAutoMerge($pullRequestId: ID!, $expectedHeadOid: GitObjectID!) {
          enablePullRequestAutoMerge(input: {
            pullRequestId: $pullRequestId,
            expectedHeadOid: $expectedHeadOid,
            mergeMethod: SQUASH
          }) {
            pullRequest { id number }
          }
        }`,
        {
          pullRequestId: freshPr.node_id,
          expectedHeadOid: input.expectedHeadSha,
        }
      );

      await MergeRecordModel.create({
        organizationId: repo.organizationId,
        repositoryId: repo._id,
        pullRequestId: pr._id,
        prNumber: pr.prNumber,
        expectedHeadSha: input.expectedHeadSha,
        mergeMethod: "native_auto_merge",
        triggeredBy: input.triggeredBy,
        actorId: input.actorId ? new mongoose.Types.ObjectId(input.actorId) : undefined,
        policyRuleId: policyRule?._id,
        policyVersion: evaluation.policyVersion,
        status: "QUEUED_NATIVE",
      });

      return { merged: false, status: "QUEUED_NATIVE" };
    }

    const { data: mergeRes } = await octokit.pulls.merge({
      owner,
      repo: repoName,
      pull_number: pr.prNumber,
      sha: input.expectedHeadSha,
      merge_method: mergeMethod,
    });

    await MergeRecordModel.create({
      organizationId: repo.organizationId,
      repositoryId: repo._id,
      pullRequestId: pr._id,
      prNumber: pr.prNumber,
      expectedHeadSha: input.expectedHeadSha,
      mergeCommitSha: mergeRes.sha,
      mergeMethod,
      triggeredBy: input.triggeredBy,
      actorId: input.actorId ? new mongoose.Types.ObjectId(input.actorId) : undefined,
      policyRuleId: policyRule?._id,
      policyVersion: evaluation.policyVersion,
      status: "SUCCESS",
    });

    await PullRequestModel.updateOne(
      { _id: pr._id },
      {
        $set: {
          state: "merged",
          mergeEligibility: "MERGED",
          mergedAt: new Date(),
          mergedByBot: input.triggeredBy === "AUTO_MERGE_ENGINE",
          mergeCommitSha: mergeRes.sha,
        },
      }
    );

    await recordActivityLog({
      organizationId: repo.organizationId,
      repositoryId: repo._id,
      pullRequestId: pr._id,
      category: "MERGE",
      severity: "SUCCESS",
      title: `PR #${pr.prNumber} Merged (${mergeMethod})`,
      description: `Merged ${pr.sourceBranch} -> ${pr.destinationBranch} with commit ${mergeRes.sha.slice(0, 7)}.`,
    });

    await recordAuditLog({
      actorType: input.triggeredBy === "AUTO_MERGE_ENGINE" ? "WORKER" : "USER",
      organizationId: repo.organizationId,
      action: "PULL_REQUEST_MERGED",
      resourceType: "PullRequest",
      resourceId: pr._id.toString(),
      changes: {
        prNumber: pr.prNumber,
        mergeMethod,
        mergeCommitSha: mergeRes.sha,
        policyVersion: evaluation.policyVersion,
      },
      outcome: "SUCCESS",
    });

    await enqueueJob({
      type: "EMAIL_NOTIFICATION",
      idempotencyKey: `email:merged:${pr._id.toString()}:${mergeRes.sha}`,
      organizationId: repo.organizationId,
      repositoryId: repo._id,
      pullRequestId: pr._id,
      payload: {
        pullRequestId: pr._id.toString(),
        templateType: "AUTO_MERGE_SUCCEEDED",
        headSha: input.expectedHeadSha,
        mergeCommitSha: mergeRes.sha,
      },
    });

    return { merged: true, status: "SUCCESS", mergeCommitSha: mergeRes.sha };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const errStatus = (err as { status?: number })?.status;
    logger.error(
      { pr: pr.prNumber, repo: repo.fullName, err: errMsg, status: errStatus },
      "GitHub merge API rejected merge request"
    );

    await MergeRecordModel.create({
      organizationId: repo.organizationId,
      repositoryId: repo._id,
      pullRequestId: pr._id,
      prNumber: pr.prNumber,
      expectedHeadSha: input.expectedHeadSha,
      mergeMethod,
      triggeredBy: input.triggeredBy,
      actorId: input.actorId ? new mongoose.Types.ObjectId(input.actorId) : undefined,
      policyRuleId: policyRule?._id,
      policyVersion: evaluation.policyVersion,
      status: "FAILED",
      errorCode: errStatus ? `GITHUB_${errStatus}` : "MERGE_ERROR",
      errorMessage: errMsg.slice(0, 1000),
    });

    await enqueueJob({
      type: "EMAIL_NOTIFICATION",
      idempotencyKey: `email:merge-failed:${pr._id.toString()}:${input.expectedHeadSha}`,
      organizationId: repo.organizationId,
      repositoryId: repo._id,
      pullRequestId: pr._id,
      payload: {
        pullRequestId: pr._id.toString(),
        templateType: "AUTO_MERGE_FAILED",
        headSha: input.expectedHeadSha,
        errorMessage: errMsg.slice(0, 300),
      },
    });

    return { merged: false, status: "FAILED", error: errMsg };
  }
}

