export const USER_ROLES = [
  "SUPER_ADMIN",
  "ADMIN",
  "DEVOPS_MANAGER",
  "DEVELOPER",
  "VIEWER",
] as const;

export type UserRole = (typeof USER_ROLES)[number];

export const ROLE_HIERARCHY: Record<UserRole, number> = {
  SUPER_ADMIN: 100,
  ADMIN: 80,
  DEVOPS_MANAGER: 60,
  DEVELOPER: 40,
  VIEWER: 20,
};

export const AUTOMATION_MODES = [
  "MONITORING_ONLY",
  "CONFLICT_DETECTION_NOTIFY",
  "AI_REVIEW_MANUAL_MERGE",
  "AUTOMATIC_MERGE",
] as const;

export type AutomationMode = (typeof AUTOMATION_MODES)[number];

export const MERGE_METHODS = [
  "merge",
  "squash",
  "rebase",
  "native_auto_merge",
] as const;

export type MergeMethod = (typeof MERGE_METHODS)[number];

export const CONFLICT_STATES = [
  "NO_CONFLICT",
  "CONFLICT_DETECTED",
  "ANALYSIS_PENDING",
  "ANALYSIS_UNAVAILABLE",
  "RESOLUTION_REQUIRED",
  "RESOLVED",
  "RECHECKING",
] as const;

export type ConflictState = (typeof CONFLICT_STATES)[number];

export const JOB_TYPES = [
  "WEBHOOK_PROCESSING",
  "REPOSITORY_SYNC",
  "PULL_REQUEST_ANALYSIS",
  "CONFLICT_DETECTION",
  "AI_CODE_REVIEW",
  "CI_STATUS_CHECK",
  "POLICY_EVALUATION",
  "AUTO_MERGE",
  "EMAIL_NOTIFICATION",
  "PERIODIC_RECONCILIATION",
] as const;

export type JobType = (typeof JOB_TYPES)[number];

export const JOB_STATUSES = [
  "PENDING",
  "RUNNING",
  "COMPLETED",
  "FAILED",
  "DEAD_LETTER",
  "CANCELLED",
] as const;

export type JobStatus = (typeof JOB_STATUSES)[number];

export const SEVERITY_LEVELS = ["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFO"] as const;
export type SeverityLevel = (typeof SEVERITY_LEVELS)[number];

export const RISK_LEVELS = ["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export const AI_RECOMMENDED_ACTIONS = [
  "APPROVE_ELIGIBLE",
  "MANUAL_REVIEW",
  "CHANGES_REQUESTED",
  "BLOCK_MERGE",
] as const;
export type AIRecommendedAction = (typeof AI_RECOMMENDED_ACTIONS)[number];

export const BOT_COMMENT_MARKER = "<!-- kaishi-ai-devops:pr-review-summary -->";
export const CHECK_RUN_NAME = "Kaishi AI DevOps / PR Validation";

export const SUPPORTED_TIMEZONES = [
  "UTC",
  "Asia/Tokyo",
  "Asia/Colombo",
  "Asia/Singapore",
  "America/New_York",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
] as const;

export const GITHUB_REQUIRED_PERMISSIONS = [
  {
    name: "Metadata",
    access: "Read",
    required: true,
    justification: "Mandatory for GitHub Apps to read repository identity and metadata.",
  },
  {
    name: "Contents",
    access: "Read (Write only when auto-merge is enabled)",
    required: true,
    justification: "Read diffs/files for conflict simulation and AI review; Write only if auto-merging.",
  },
  {
    name: "Pull requests",
    access: "Read & Write",
    required: true,
    justification: "Read PR metadata/files and publish review summary comments and inline feedback.",
  },
  {
    name: "Checks",
    access: "Read & Write",
    required: true,
    justification: "Monitor CI check runs and publish Kaishi AI DevOps / PR Validation check runs.",
  },
  {
    name: "Commit statuses",
    access: "Read",
    required: true,
    justification: "Evaluate legacy commit statuses reported by external CI systems.",
  },
  {
    name: "Actions",
    access: "Read",
    required: true,
    justification: "Inspect GitHub Actions workflow runs for build and test verification.",
  },
] as const;

export const SENSITIVE_FILE_PATTERNS: RegExp[] = [
  /(^|\/)\.env(\..+)?$/i,
  /\.(pem|key|p12|pfx|jks|keystore|crt|cer|der)$/i,
  /(^|\/)(id_rsa|id_dsa|id_ed25519|id_ecdsa)(\.pub)?$/i,
  /(^|\/)(secrets?|credentials?|passwords?)(\.[a-z0-9]+)?$/i,
  /(^|\/)\.npmrc$/i,
  /(^|\/)\.pypirc$/i,
  /(^|\/)service[-_]?account.*\.json$/i,
  /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|poetry\.lock|composer\.lock)$/i,
  /\.(png|jpe?g|gif|webp|ico|pdf|zip|tar|gz|woff2?|ttf|eot|mp4|mp3|exe|dll|so|dylib|wasm)$/i,
  /(^|\/)(dist|build|\.next|node_modules|vendor)\//i,
];

