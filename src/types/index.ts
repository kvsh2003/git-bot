import type {
  UserRole,
  AutomationMode,
  ConflictState,
  SeverityLevel,
  RiskLevel,
  AIRecommendedAction,
  MergeMethod,
  JobType,
  JobStatus,
} from "@/constants";

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  meta?: {
    page?: number;
    limit?: number;
    total?: number;
    totalPages?: number;
    correlationId?: string;
  };
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
  meta?: {
    correlationId?: string;
  };
}

export type ApiResponse<T> = ApiSuccessResponse<T> | ApiErrorResponse;

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  image?: string | null;
  role: UserRole;
  organizationIds: string[];
  githubUserId?: string;
  githubUsername?: string;
  status: "ACTIVE" | "INVITED" | "SUSPENDED";
}

export interface AIReviewFinding {
  severity: SeverityLevel;
  category:
    | "BUG"
    | "SECURITY"
    | "PERFORMANCE"
    | "LOGIC"
    | "ERROR_HANDLING"
    | "TYPESCRIPT"
    | "API_DESIGN"
    | "DATABASE"
    | "MAINTAINABILITY"
    | "TESTING";
  file: string;
  line: number;
  title: string;
  description: string;
  recommendation: string;
  suggestedCode: string;
  confidence: number;
  validLocation?: boolean;
}

export interface AIReviewResult {
  summary: string;
  riskLevel: RiskLevel;
  reviewScore: number;
  findings: AIReviewFinding[];
  conflictExplanation: string;
  recommendedAction: AIRecommendedAction;
}

export interface PolicyEvaluationOutcome {
  eligible: boolean;
  finalStatus: "ELIGIBLE_FOR_MERGE" | "AUTO_MERGED" | "MERGE_BLOCKED" | "MONITORING_ONLY";
  reasons: string[];
  checks: {
    prOpen: boolean;
    notDraft: boolean;
    repoAuthorized: boolean;
    branchAllowed: boolean;
    headShaCurrent: boolean;
    noConflicts: boolean;
    ciPassed: boolean;
    approvalsMet: boolean;
    noBlockingReviews: boolean;
    securityPassed: boolean;
    aiReviewPassed: boolean;
    autoMergeEnabled: boolean;
    killSwitchOff: boolean;
  };
  policyVersion: number;
}

export type {
  UserRole,
  AutomationMode,
  ConflictState,
  SeverityLevel,
  RiskLevel,
  AIRecommendedAction,
  MergeMethod,
  JobType,
  JobStatus,
};

