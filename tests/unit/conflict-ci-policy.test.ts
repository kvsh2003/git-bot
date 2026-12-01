import { describe, it, expect } from "vitest";
import { evaluateGitHubMergeability } from "@/modules/conflict-detection/conflict.engine";
import { computeCiStatus } from "@/modules/pull-requests/pr-analysis.service";
import { evaluateMergePolicy, type PolicyEvaluationInput } from "@/modules/merge-engine/policy.engine";

function makeEligiblePolicyInput(
  overrides?: Partial<PolicyEvaluationInput>
): PolicyEvaluationInput {
  return {
    pr: {
      state: "open",
      draft: false,
      destinationBranch: "main",
      headSha: "abc1234",
      reviewedHeadSha: "abc1234",
      conflictState: "NO_CONFLICT",
      ciStatus: "PASSED",
      approvalsCount: 1,
      changesRequestedCount: 0,
      aiReviewStatus: "COMPLETED",
      changedFilesCount: 5,
      additions: 80,
      deletions: 20,
    },
    repository: {
      authorized: true,
      automationMode: "AUTOMATIC_MERGE",
      automationPaused: false,
      allowedDestinationBranches: ["main"],
      requiredChecks: ["build", "test"],
    },
    policy: {
      enabled: true,
      version: 2,
      requiredApprovals: 1,
      requireAiReview: true,
      blockOnSecuritySeverity: "HIGH",
      maxPrChangedFiles: 100,
      maxPrChangedLines: 2500,
      autoMergeApprovedByAdmin: true,
      allowedDestinationBranches: ["main"],
      requiredChecks: ["build", "test"],
    },
    openSecurityFindings: [],
    system: {
      globalAutomationEnabled: true,
      emergencyKillSwitch: false,
      autoMergeGlobalEnabled: true,
    },
    ...overrides,
  };
}

describe("Deterministic Conflict Detection", () => {
  it("detects merge conflicts when mergeable=false or mergeable_state=dirty", () => {
    const res = evaluateGitHubMergeability({
      mergeable: false,
      mergeableState: "dirty",
      draft: false,
      sourceBranch: "feature/x",
      destinationBranch: "main",
    });
    expect(res.state).toBe("CONFLICT_DETECTED");
    expect(res.shouldRetry).toBe(false);
  });

  it("retries when mergeable is null/unknown and never treats null as conflict-free", () => {
    const first = evaluateGitHubMergeability({
      mergeable: null,
      mergeableState: "unknown",
      draft: false,
      sourceBranch: "feature/x",
      destinationBranch: "main",
      attemptNumber: 1,
    });
    expect(first.state).toBe("ANALYSIS_PENDING");
    expect(first.shouldRetry).toBe(true);

    const exhausted = evaluateGitHubMergeability({
      mergeable: null,
      mergeableState: "unknown",
      draft: false,
      sourceBranch: "feature/x",
      destinationBranch: "main",
      attemptNumber: 4,
    });
    expect(exhausted.state).toBe("ANALYSIS_UNAVAILABLE");
    expect(exhausted.shouldRetry).toBe(false);
  });

  it("handles outdated/behind target branches accurately", () => {
    const res = evaluateGitHubMergeability({
      mergeable: true,
      mergeableState: "behind",
      draft: false,
      sourceBranch: "feature/x",
      destinationBranch: "main",
    });
    expect(res.state).toBe("NO_CONFLICT");
    expect(res.diagnostics).toContain("behind");
  });
});

describe("CI Status Computation", () => {
  it("marks missing CI workflows as NOT_CONFIGURED when no checks exist", () => {
    expect(computeCiStatus([], [])).toBe("NOT_CONFIGURED");
    expect(computeCiStatus([], ["build"])).toBe("UNKNOWN");
  });

  it("detects failed CI checks and never passes skipped mandatory checks", () => {
    expect(
      computeCiStatus(
        [{ name: "build", status: "completed", conclusion: "failure", source: "check_run" }],
        ["build"]
      )
    ).toBe("FAILED");

    expect(
      computeCiStatus(
        [{ name: "test", status: "completed", conclusion: "skipped", source: "check_run" }],
        ["test"]
      )
    ).toBe("FAILED");

    expect(
      computeCiStatus(
        [
          { name: "build", status: "completed", conclusion: "success", source: "check_run" },
          { name: "test", status: "completed", conclusion: "success", source: "check_run" },
        ],
        ["build", "test"]
      )
    ).toBe("PASSED");
  });
});

describe("Safe Automatic Merge Policy Engine", () => {
  it("allows merge eligibility when all gates pass", () => {
    const outcome = evaluateMergePolicy(makeEligiblePolicyInput());
    expect(outcome.eligible).toBe(true);
    expect(outcome.finalStatus).toBe("ELIGIBLE_FOR_MERGE");
    expect(outcome.checks.autoMergeEnabled).toBe(true);
  });

  it("blocks draft PRs", () => {
    const input = makeEligiblePolicyInput();
    input.pr.draft = true;
    const outcome = evaluateMergePolicy(input);
    expect(outcome.eligible).toBe(false);
    expect(outcome.checks.notDraft).toBe(false);
  });

  it("blocks when required human approval is missing or changes are requested", () => {
    const input1 = makeEligiblePolicyInput();
    input1.pr.approvalsCount = 0;
    expect(evaluateMergePolicy(input1).eligible).toBe(false);

    const input2 = makeEligiblePolicyInput();
    input2.pr.changesRequestedCount = 1;
    expect(evaluateMergePolicy(input2).eligible).toBe(false);
  });

  it("blocks when head SHA changed after review", () => {
    const input = makeEligiblePolicyInput();
    input.pr.headSha = "newsha999";
    input.pr.reviewedHeadSha = "oldsha111";
    const outcome = evaluateMergePolicy(input);
    expect(outcome.eligible).toBe(false);
    expect(outcome.checks.headShaCurrent).toBe(false);
  });

  it("blocks when AI review is required and stale/outdated", () => {
    const input = makeEligiblePolicyInput();
    input.pr.aiReviewStatus = "STALE";
    const outcome = evaluateMergePolicy(input);
    expect(outcome.eligible).toBe(false);
    expect(outcome.checks.aiReviewPassed).toBe(false);
  });

  it("blocks when emergency kill switch is active", () => {
    const input = makeEligiblePolicyInput();
    input.system.emergencyKillSwitch = true;
    const outcome = evaluateMergePolicy(input);
    expect(outcome.eligible).toBe(false);
    expect(outcome.checks.killSwitchOff).toBe(false);
  });

  it("supports wildcard '*' and prefix 'release/*' destination branch patterns", () => {
    const anyBranchInput = makeEligiblePolicyInput();
    anyBranchInput.repository.allowedDestinationBranches = ["*"];
    anyBranchInput.pr.destinationBranch = "production";
    expect(evaluateMergePolicy(anyBranchInput).checks.branchAllowed).toBe(true);

    const releaseInput = makeEligiblePolicyInput();
    releaseInput.repository.allowedDestinationBranches = ["main", "release/*"];
    releaseInput.pr.destinationBranch = "release/v2.4";
    expect(evaluateMergePolicy(releaseInput).checks.branchAllowed).toBe(true);

    releaseInput.pr.destinationBranch = "hotfix/urgent";
    expect(evaluateMergePolicy(releaseInput).checks.branchAllowed).toBe(false);
  });

  it("blocks on deterministic HIGH security finding, but advisory AI finding does not override deterministic gates", () => {
    const withDet = makeEligiblePolicyInput({
      openSecurityFindings: [{ severity: "HIGH", source: "DETERMINISTIC_SECRET_SCAN" }],
    });
    expect(evaluateMergePolicy(withDet).eligible).toBe(false);

    const withAiOnly = makeEligiblePolicyInput({
      openSecurityFindings: [{ severity: "HIGH", source: "AI_ADVISORY" }],
    });
    expect(evaluateMergePolicy(withAiOnly).eligible).toBe(true);
  });
});

