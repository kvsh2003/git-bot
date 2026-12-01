import { BOT_COMMENT_MARKER, CHECK_RUN_NAME } from "@/constants";
import { getEnv } from "@/config/env";
import { getInstallationOctokit } from "@/lib/github/app";
import {
  AIReviewModel,
  ConflictReportModel,
  PullRequestModel,
  RepositoryModel,
  SecurityFindingModel,
  type IPullRequest,
} from "@/models";
import type { PolicyEvaluationOutcome } from "@/types";
import { logger } from "@/lib/logger";

export function formatPRSummaryComment(input: {
  repoName: string;
  pr: IPullRequest;
  conflictingFiles: string[];
  deterministicSecurityCount: number;
  aiSummary?: string;
  aiScore?: number;
  aiRiskLevel?: string;
  aiFindingsCount?: number;
  evaluation: PolicyEvaluationOutcome;
  dashboardUrl: string;
}): string {
  const conflictLabel =
    input.pr.conflictState === "NO_CONFLICT" || input.pr.conflictState === "RESOLVED"
      ? "None"
      : input.pr.conflictState === "CONFLICT_DETECTED" ||
          input.pr.conflictState === "RESOLUTION_REQUIRED"
        ? "Detected"
        : input.pr.conflictState.replace(/_/g, " ");

  const ciLabel =
    input.pr.ciStatus === "PASSED"
      ? "Passed"
      : input.pr.ciStatus === "FAILED"
        ? "Failed"
        : input.pr.ciStatus === "NOT_CONFIGURED"
          ? "Not Configured"
          : input.pr.ciStatus === "PENDING"
            ? "Pending"
            : "Unknown";

  const securityLabel =
    input.deterministicSecurityCount > 0
      ? `Findings Detected (${input.deterministicSecurityCount} deterministic)`
      : input.pr.securityStatus === "FINDINGS_DETECTED"
        ? "Advisory Findings Detected"
        : "Clean";

  const approvalLabel =
    input.pr.changesRequestedCount > 0
      ? `Changes Requested (${input.pr.changesRequestedCount})`
      : input.pr.approvalsCount > 0
        ? `Approved (${input.pr.approvalsCount})`
        : "Pending";

  const finalStatusLabel =
    input.evaluation.finalStatus === "AUTO_MERGED"
      ? "Auto-Merged"
      : input.evaluation.finalStatus === "ELIGIBLE_FOR_MERGE"
        ? "Merge Eligible"
        : input.evaluation.finalStatus === "MONITORING_ONLY"
          ? "Monitoring Only"
          : "Merge Blocked";

  const lines: string[] = [
    BOT_COMMENT_MARKER,
    `## Kaishi AI DevOps — Automated PR Review`,
    ``,
    `| Field | Status |`,
    `| :--- | :--- |`,
    `| **Repository** | \`${input.repoName}\` |`,
    `| **Pull Request** | #${input.pr.prNumber} (\`${input.pr.headSha.slice(0, 7)}\`) |`,
    `| **Branches** | \`${input.pr.sourceBranch}\` → \`${input.pr.destinationBranch}\` |`,
    `| **Merge Conflict** | ${conflictLabel} |`,
    `| **CI / Checks** | ${ciLabel} |`,
    `| **Security Scan** | ${securityLabel} |`,
    `| **Approval Status** | ${approvalLabel} |`,
    `| **AI Review** | ${
      input.aiScore !== undefined
        ? `Score ${input.aiScore}/100 (${input.aiRiskLevel}, ${input.aiFindingsCount ?? 0} findings)`
        : input.pr.aiReviewStatus.replace(/_/g, " ")
    } |`,
    `| **Final Status** | **${finalStatusLabel}** |`,
  ];

  if (input.conflictingFiles.length > 0) {
    lines.push("", "### Conflicting Files");
    for (const file of input.conflictingFiles) {
      lines.push(`- \`${file}\``);
    }
  }

  if (input.aiSummary) {
    lines.push("", "### AI Code Review Summary (Advisory)", input.aiSummary);
  }

  if (input.evaluation.reasons.length > 0) {
    lines.push("", "### Policy & Blocking Details");
    for (const reason of input.evaluation.reasons) {
      lines.push(`- ${reason}`);
    }
  }

  lines.push(
    "",
    `[View Full Report in Kaishi AI DevOps Dashboard](${input.dashboardUrl})`,
    "",
    `<sub>Automated report by Kaishi AI DevOps • Head commit \`${input.pr.headSha}\` • Advisory review does not substitute for human approval.</sub>`
  );

  return lines.join("\n");
}

export async function publishGitHubPRFeedback(input: {
  pullRequestId: string;
  evaluation: PolicyEvaluationOutcome;
}): Promise<void> {
  const pr = await PullRequestModel.findById(input.pullRequestId);
  if (!pr) return;
  const repo = await RepositoryModel.findById(pr.repositoryId);
  if (!repo || !repo.authorized) return;

  const env = getEnv();
  const octokit = await getInstallationOctokit(repo.installationId);
  const [owner, repoName] = repo.fullName.split("/");

  const [conflictReport, aiReview, detSecCount] = await Promise.all([
    pr.latestConflictReportId
      ? ConflictReportModel.findById(pr.latestConflictReportId)
      : null,
    pr.latestAiReviewId ? AIReviewModel.findById(pr.latestAiReviewId) : null,
    SecurityFindingModel.countDocuments({
      pullRequestId: pr._id,
      headSha: pr.headSha,
      remediationStatus: "OPEN",
      source: { $in: ["DETERMINISTIC_SECRET_SCAN", "DETERMINISTIC_STATIC_RULE"] },
    }),
  ]);

  const dashboardUrl = `${env.APP_URL.replace(/\/$/, "")}/pull-requests/${pr._id.toString()}`;
  const commentBody = formatPRSummaryComment({
    repoName: repo.name,
    pr,
    conflictingFiles: conflictReport?.conflictingFiles?.map((f) => f.path) || [],
    deterministicSecurityCount: detSecCount,
    aiSummary: aiReview?.status === "COMPLETED" ? aiReview.summary : undefined,
    aiScore: aiReview?.status === "COMPLETED" ? aiReview.reviewScore : undefined,
    aiRiskLevel: aiReview?.status === "COMPLETED" ? aiReview.riskLevel : undefined,
    aiFindingsCount: aiReview?.status === "COMPLETED" ? aiReview.findings.length : undefined,
    evaluation: input.evaluation,
    dashboardUrl,
  });

  // 1. Update single bot summary comment (using BOT_COMMENT_MARKER to avoid duplicates)
  try {
    let commentId = pr.botCommentId;
    if (!commentId) {
      const { data: comments } = await octokit.issues.listComments({
        owner,
        repo: repoName,
        issue_number: pr.prNumber,
        per_page: 100,
      });
      const existing = comments.find((c) => c.body?.includes(BOT_COMMENT_MARKER));
      commentId = existing?.id;
    }

    if (commentId) {
      await octokit.issues.updateComment({
        owner,
        repo: repoName,
        comment_id: commentId,
        body: commentBody,
      });
    } else {
      const { data: created } = await octokit.issues.createComment({
        owner,
        repo: repoName,
        issue_number: pr.prNumber,
        body: commentBody,
      });
      commentId = created.id;
    }

    if (commentId && commentId !== pr.botCommentId) {
      await PullRequestModel.updateOne({ _id: pr._id }, { $set: { botCommentId: commentId } });
    }
  } catch (err) {
    logger.error(
      { pr: pr.prNumber, repo: repo.fullName, err: err instanceof Error ? err.message : String(err) },
      "Failed to publish/update PR summary comment"
    );
  }

  // 2. Publish GitHub Check Run ("Kaishi AI DevOps / PR Validation")
  try {
    const isPending =
      pr.conflictState === "ANALYSIS_PENDING" ||
      pr.conflictState === "RECHECKING" ||
      pr.ciStatus === "PENDING";

    const conclusion: "success" | "failure" | "action_required" | "neutral" =
      input.evaluation.finalStatus === "ELIGIBLE_FOR_MERGE" ||
      input.evaluation.finalStatus === "AUTO_MERGED"
        ? "success"
        : input.evaluation.finalStatus === "MONITORING_ONLY"
          ? "neutral"
          : pr.conflictState === "CONFLICT_DETECTED" ||
              pr.conflictState === "RESOLUTION_REQUIRED"
            ? "action_required"
            : "failure";

    const checkPayload = {
      owner,
      repo: repoName,
      name: CHECK_RUN_NAME,
      head_sha: pr.headSha,
      details_url: dashboardUrl,
      status: isPending ? ("in_progress" as const) : ("completed" as const),
      ...(!isPending ? { conclusion, completed_at: new Date().toISOString() } : {}),
      output: {
        title: `Kaishi AI DevOps: ${input.evaluation.finalStatus.replace(/_/g, " ")}`,
        summary: commentBody,
      },
    };

    const { data: checkRun } = await octokit.checks.create(checkPayload);
    await PullRequestModel.updateOne(
      { _id: pr._id },
      { $set: { botCheckRunId: checkRun.id } }
    );
  } catch (err) {
    logger.error(
      { pr: pr.prNumber, repo: repo.fullName, err: err instanceof Error ? err.message : String(err) },
      "Failed to create/update GitHub Check Run"
    );
  }
}

