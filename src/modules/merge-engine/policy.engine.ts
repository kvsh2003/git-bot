import type { AutomationMode, ConflictState, SeverityLevel } from "@/constants";
import type { PolicyEvaluationOutcome } from "@/types";

const SEVERITY_RANK: Record<SeverityLevel, number> = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
  INFO: 0,
};

export interface PolicyEvaluationInput {
  pr: {
    state: "open" | "closed" | "merged";
    draft: boolean;
    destinationBranch: string;
    headSha: string;
    reviewedHeadSha?: string;
    conflictState: ConflictState;
    ciStatus: "PASSED" | "FAILED" | "PENDING" | "NOT_CONFIGURED" | "UNKNOWN";
    approvalsCount: number;
    changesRequestedCount: number;
    aiReviewStatus: "NOT_RUN" | "PENDING" | "COMPLETED" | "STALE" | "FAILED" | "DISABLED";
    changedFilesCount: number;
    additions: number;
    deletions: number;
  };
  repository: {
    authorized: boolean;
    automationMode: AutomationMode;
    automationPaused: boolean;
    allowedDestinationBranches: string[];
    requiredChecks: string[];
  };
  policy: {
    enabled: boolean;
    version: number;
    requiredApprovals: number;
    requireAiReview: boolean;
    blockOnSecuritySeverity: SeverityLevel;
    maxPrChangedFiles: number;
    maxPrChangedLines: number;
    autoMergeApprovedByAdmin: boolean;
    allowedDestinationBranches: string[];
    requiredChecks: string[];
  };
  openSecurityFindings: Array<{
    severity: SeverityLevel;
    source: string;
  }>;
  system: {
    globalAutomationEnabled: boolean;
    emergencyKillSwitch: boolean;
    autoMergeGlobalEnabled: boolean;
  };
}

export function evaluateMergePolicy(input: PolicyEvaluationInput): PolicyEvaluationOutcome {
  const reasons: string[] = [];

  const killSwitchOff = !input.system.emergencyKillSwitch;
  if (!killSwitchOff) {
    reasons.push("Global emergency automation kill switch is active.");
  }

  const prOpen = input.pr.state === "open";
  if (!prOpen) {
    reasons.push(`Pull Request is ${input.pr.state} (must be open).`);
  }

  const notDraft = !input.pr.draft;
  if (!notDraft) {
    reasons.push("Pull Request is currently marked as Draft.");
  }

  const repoAuthorized =
    input.repository.authorized && !input.repository.automationPaused && input.system.globalAutomationEnabled;
  if (!input.repository.authorized) {
    reasons.push("Repository is not authorized by an active GitHub App installation.");
  }
  if (input.repository.automationPaused) {
    reasons.push("Automation is paused for this repository.");
  }
  if (!input.system.globalAutomationEnabled) {
    reasons.push("Global automation is disabled in system settings.");
  }

  const allowedBranches =
    input.repository.allowedDestinationBranches.length > 0
      ? input.repository.allowedDestinationBranches
      : input.policy.allowedDestinationBranches;
  const matchesAllowedBranch = (branch: string, patterns: string[]): boolean => {
    if (patterns.length === 0) return true;
    return patterns.some((pattern) => {
      const p = pattern.trim();
      if (!p || p === "*") return true;
      if (p.endsWith("/*")) {
        const prefix = p.slice(0, -1);
        return branch.startsWith(prefix);
      }
      return p === branch;
    });
  };
  const branchAllowed = matchesAllowedBranch(input.pr.destinationBranch, allowedBranches);
  if (!branchAllowed) {
    reasons.push(
      `Destination branch '${input.pr.destinationBranch}' is not in allowed branches (${allowedBranches.join(", ")}).`
    );
  }

  const headShaCurrent =
    !input.pr.reviewedHeadSha || input.pr.reviewedHeadSha === input.pr.headSha;
  if (!headShaCurrent) {
    reasons.push("Pull Request head commit SHA changed after the last evaluation.");
  }

  const noConflicts =
    input.pr.conflictState === "NO_CONFLICT" || input.pr.conflictState === "RESOLVED";
  if (!noConflicts) {
    reasons.push(`Conflict status is '${input.pr.conflictState}' — clean mergeability required.`);
  }

  const requiredChecks =
    input.repository.requiredChecks.length > 0
      ? input.repository.requiredChecks
      : input.policy.requiredChecks;

  let ciPassed = false;
  if (input.pr.ciStatus === "PASSED") {
    ciPassed = true;
  } else if (input.pr.ciStatus === "NOT_CONFIGURED" && requiredChecks.length === 0) {
    // Explicitly mark missing CI as NOT_CONFIGURED; block auto-merge when required checks are specified or when strict
    ciPassed = false;
    reasons.push("CI/CD checks are Not Configured for this repository; automatic merge requires verified passing checks.");
  } else {
    ciPassed = false;
    reasons.push(`Required CI/CD checks have status '${input.pr.ciStatus}'.`);
  }

  const approvalsMet = input.pr.approvalsCount >= input.policy.requiredApprovals;
  if (!approvalsMet) {
    reasons.push(
      `Requires at least ${input.policy.requiredApprovals} human approval(s); currently has ${input.pr.approvalsCount}.`
    );
  }

  const noBlockingReviews = input.pr.changesRequestedCount === 0;
  if (!noBlockingReviews) {
    reasons.push(
      `${input.pr.changesRequestedCount} reviewer(s) requested changes.`
    );
  }

  const thresholdRank = SEVERITY_RANK[input.policy.blockOnSecuritySeverity] ?? 3;
  const blockingFindings = input.openSecurityFindings.filter(
    (f) =>
      f.source !== "AI_ADVISORY" &&
      (SEVERITY_RANK[f.severity] ?? 0) >= thresholdRank
  );
  const securityPassed = blockingFindings.length === 0;
  if (!securityPassed) {
    reasons.push(
      `${blockingFindings.length} deterministic security finding(s) at or above ${input.policy.blockOnSecuritySeverity} severity must be resolved.`
    );
  }

  const aiReviewPassed =
    !input.policy.requireAiReview || input.pr.aiReviewStatus === "COMPLETED";
  if (!aiReviewPassed) {
    reasons.push(`AI code review is required by policy (current status: ${input.pr.aiReviewStatus}).`);
  }

  const totalChangedLines = input.pr.additions + input.pr.deletions;
  if (input.pr.changedFilesCount > input.policy.maxPrChangedFiles) {
    reasons.push(
      `Pull Request modifies ${input.pr.changedFilesCount} files (policy max: ${input.policy.maxPrChangedFiles}).`
    );
  }
  if (totalChangedLines > input.policy.maxPrChangedLines) {
    reasons.push(
      `Pull Request modifies ${totalChangedLines} lines (policy max: ${input.policy.maxPrChangedLines}).`
    );
  }

  const autoMergeEnabled =
    input.repository.automationMode === "AUTOMATIC_MERGE" &&
    input.policy.autoMergeApprovedByAdmin &&
    input.system.autoMergeGlobalEnabled &&
    input.policy.enabled;

  if (input.repository.automationMode === "MONITORING_ONLY") {
    return {
      eligible: false,
      finalStatus: "MONITORING_ONLY",
      reasons,
      checks: {
        prOpen,
        notDraft,
        repoAuthorized,
        branchAllowed,
        headShaCurrent,
        noConflicts,
        ciPassed,
        approvalsMet,
        noBlockingReviews,
        securityPassed,
        aiReviewPassed,
        autoMergeEnabled: false,
        killSwitchOff,
      },
      policyVersion: input.policy.version,
    };
  }

  const allQualityGatesPassed =
    prOpen &&
    notDraft &&
    repoAuthorized &&
    branchAllowed &&
    headShaCurrent &&
    noConflicts &&
    ciPassed &&
    approvalsMet &&
    noBlockingReviews &&
    securityPassed &&
    aiReviewPassed &&
    killSwitchOff &&
    input.pr.changedFilesCount <= input.policy.maxPrChangedFiles &&
    totalChangedLines <= input.policy.maxPrChangedLines;

  return {
    eligible: allQualityGatesPassed,
    finalStatus: allQualityGatesPassed ? "ELIGIBLE_FOR_MERGE" : "MERGE_BLOCKED",
    reasons,
    checks: {
      prOpen,
      notDraft,
      repoAuthorized,
      branchAllowed,
      headShaCurrent,
      noConflicts,
      ciPassed,
      approvalsMet,
      noBlockingReviews,
      securityPassed,
      aiReviewPassed,
      autoMergeEnabled,
      killSwitchOff,
    },
    policyVersion: input.policy.version,
  };
}

