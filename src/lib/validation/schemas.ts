import { z } from "zod";
import {
  AUTOMATION_MODES,
  MERGE_METHODS,
  RISK_LEVELS,
  SEVERITY_LEVELS,
  AI_RECOMMENDED_ACTIONS,
  USER_ROLES,
} from "@/constants";

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(200).optional(),
  sortBy: z.string().trim().max(64).optional(),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
});

export const aiFindingSchema = z.object({
  severity: z.enum(SEVERITY_LEVELS),
  category: z.enum([
    "BUG",
    "SECURITY",
    "PERFORMANCE",
    "LOGIC",
    "ERROR_HANDLING",
    "TYPESCRIPT",
    "API_DESIGN",
    "DATABASE",
    "MAINTAINABILITY",
    "TESTING",
  ]),
  file: z.string().min(1).max(500),
  line: z.coerce.number().int().min(0),
  title: z.string().min(1).max(300),
  description: z.string().min(1).max(4000),
  recommendation: z.string().min(1).max(4000),
  suggestedCode: z.string().max(4000).default(""),
  confidence: z.coerce.number().min(0).max(1),
});

export const aiReviewResponseSchema = z.object({
  summary: z.string().min(1).max(4000),
  riskLevel: z.enum(RISK_LEVELS),
  reviewScore: z.coerce.number().min(0).max(100),
  findings: z.array(aiFindingSchema).max(100),
  conflictExplanation: z.string().max(4000).default(""),
  recommendedAction: z.enum(AI_RECOMMENDED_ACTIONS),
});

export const repositoryUpdateSchema = z.object({
  automationMode: z.enum(AUTOMATION_MODES).optional(),
  automationPaused: z.boolean().optional(),
  aiDataProcessingApproved: z.boolean().optional(),
  technologyStack: z.string().trim().max(64).optional(),
  requiredChecks: z.array(z.string().trim().min(1).max(120)).max(50).optional(),
  allowedDestinationBranches: z.array(z.string().trim().min(1).max(120)).max(50).optional(),
  excludedPaths: z.array(z.string().trim().min(1).max(200)).max(100).optional(),
  policyOnboardingStatus: z
    .enum(["NOT_CONFIGURED", "IN_PROGRESS", "CONFIGURED", "VERIFIED"])
    .optional(),
});

export const automationRuleSchema = z.object({
  name: z.string().trim().min(2).max(120),
  scope: z.enum(["GLOBAL", "ORGANIZATION", "REPOSITORY"]),
  organizationId: z.string().optional(),
  repositoryId: z.string().optional(),
  enabled: z.boolean().default(true),
  automationMode: z.enum(AUTOMATION_MODES).default("MONITORING_ONLY"),
  allowedDestinationBranches: z.array(z.string().trim().min(1)).default(["main"]),
  requiredChecks: z.array(z.string().trim().min(1)).default([]),
  requiredApprovals: z.coerce.number().int().min(0).max(10).default(1),
  requireAiReview: z.boolean().default(false),
  blockOnSecuritySeverity: z.enum(SEVERITY_LEVELS).default("HIGH"),
  allowedMergeMethods: z.array(z.enum(MERGE_METHODS)).min(1).default(["squash"]),
  maxPrChangedFiles: z.coerce.number().int().min(1).max(2000).default(100),
  maxPrChangedLines: z.coerce.number().int().min(10).max(50000).default(2500),
  autoMergeApprovedByAdmin: z.boolean().default(false),
  notifyOnConflict: z.boolean().default(true),
  notifyOnCiFailure: z.boolean().default(true),
  notifyOnSecurityFinding: z.boolean().default(true),
  notifyOnMergeEligible: z.boolean().default(true),
  notifyOnAutoMerge: z.boolean().default(true),
});

export const developerUpsertSchema = z.object({
  name: z.string().trim().min(1).max(120),
  githubUsername: z.string().trim().min(1).max(100),
  githubUserId: z.string().trim().max(64).optional(),
  verifiedEmail: z.string().email().optional().or(z.literal("")),
  emailVerified: z.boolean().default(false),
  organizationId: z.string().min(1),
  repositoryIds: z.array(z.string()).default([]),
  notificationPreferences: z
    .object({
      emailEnabled: z.boolean().default(true),
      onConflict: z.boolean().default(true),
      onCiFailure: z.boolean().default(true),
      onSecurityFinding: z.boolean().default(true),
      onChangesRequested: z.boolean().default(true),
      onMergeEligible: z.boolean().default(true),
      onAutoMerge: z.boolean().default(true),
    })
    .optional(),
});

export const systemSettingsUpdateSchema = z.object({
  globalAutomationEnabled: z.boolean().optional(),
  emergencyKillSwitch: z.boolean().optional(),
  emergencyKillSwitchReason: z.string().max(500).optional(),
  aiReviewGlobalEnabled: z.boolean().optional(),
  autoMergeGlobalEnabled: z.boolean().optional(),
  emailNotificationsGlobalEnabled: z.boolean().optional(),
  defaultTimezone: z.string().min(2).max(64).optional(),
  webhookRetentionDays: z.coerce.number().int().min(1).max(365).optional(),
  auditLogRetentionDays: z.coerce.number().int().min(30).max(3650).optional(),
  aiDailyTokenLimit: z.coerce.number().int().min(1000).max(10000000).optional(),
  aiCostPer1kInputTokensUsd: z.coerce.number().min(0).max(10).optional(),
  aiCostPer1kOutputTokensUsd: z.coerce.number().min(0).max(10).optional(),
  maintenanceMode: z.boolean().optional(),
});

export const userInviteSchema = z.object({
  email: z.string().email(),
  name: z.string().trim().min(2).max(120),
  role: z.enum(USER_ROLES),
  githubUsername: z.string().trim().max(100).optional(),
  organizationIds: z.array(z.string()).default([]),
  password: z.string().min(12).max(128).optional(),
});

export const manualMergeSchema = z.object({
  method: z.enum(MERGE_METHODS).optional(),
  expectedHeadSha: z.string().min(7).max(64).optional(),
});

