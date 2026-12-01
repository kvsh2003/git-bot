import { connectDatabase } from "@/lib/database/connection";
import { AutomationRuleModel } from "@/models";

export const UNIVERSAL_RULE_PRESETS = [
  {
    name: "Universal Default — Conflict, Security & AI Review Guard",
    scope: "GLOBAL" as const,
    enabled: true,
    automationMode: "AI_REVIEW_MANUAL_MERGE" as const,
    allowedDestinationBranches: ["*"],
    requiredChecks: [],
    requiredApprovals: 1,
    requireAiReview: false,
    blockOnSecuritySeverity: "HIGH" as const,
    allowedMergeMethods: ["squash" as const, "merge" as const, "rebase" as const],
    maxPrChangedFiles: 150,
    maxPrChangedLines: 4000,
    autoMergeApprovedByAdmin: false,
    notifyOnConflict: true,
    notifyOnCiFailure: true,
    notifyOnSecurityFinding: true,
    notifyOnMergeEligible: true,
    notifyOnAutoMerge: true,
  },
  {
    name: "Strict Production Branch Protection (Template)",
    scope: "GLOBAL" as const,
    enabled: false,
    automationMode: "AI_REVIEW_MANUAL_MERGE" as const,
    allowedDestinationBranches: ["main", "master", "production", "release/*"],
    requiredChecks: ["build", "test"],
    requiredApprovals: 2,
    requireAiReview: true,
    blockOnSecuritySeverity: "HIGH" as const,
    allowedMergeMethods: ["squash" as const],
    maxPrChangedFiles: 80,
    maxPrChangedLines: 2000,
    autoMergeApprovedByAdmin: false,
    notifyOnConflict: true,
    notifyOnCiFailure: true,
    notifyOnSecurityFinding: true,
    notifyOnMergeEligible: true,
    notifyOnAutoMerge: true,
  },
  {
    name: "Controlled Staging/Dev Auto-Merge (Opt-In Template)",
    scope: "GLOBAL" as const,
    enabled: false,
    automationMode: "AUTOMATIC_MERGE" as const,
    allowedDestinationBranches: ["develop", "staging"],
    requiredChecks: [],
    requiredApprovals: 1,
    requireAiReview: true,
    blockOnSecuritySeverity: "HIGH" as const,
    allowedMergeMethods: ["squash" as const],
    maxPrChangedFiles: 60,
    maxPrChangedLines: 1500,
    autoMergeApprovedByAdmin: false,
    notifyOnConflict: true,
    notifyOnCiFailure: true,
    notifyOnSecurityFinding: true,
    notifyOnMergeEligible: true,
    notifyOnAutoMerge: true,
  },
];

/**
 * Ensures universal multi-tenant global baseline automation rules exist without
 * overwriting any administrator-customized rules.
 */
export async function ensureUniversalDefaultRules(): Promise<{
  createdCount: number;
  existingCount: number;
}> {
  await connectDatabase();
  let createdCount = 0;
  let existingCount = 0;

  for (const preset of UNIVERSAL_RULE_PRESETS) {
    const existing = await AutomationRuleModel.findOne({
      scope: preset.scope,
      name: preset.name,
    }).lean();

    if (existing) {
      existingCount += 1;
      continue;
    }

    await AutomationRuleModel.create({
      ...preset,
      version: 1,
    });
    createdCount += 1;
  }

  return { createdCount, existingCount };
}

