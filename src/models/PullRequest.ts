import mongoose, { Schema, type Document, type Model } from "mongoose";
import { CONFLICT_STATES, type ConflictState } from "@/constants";

export interface IPRCheckSummary {
  name: string;
  status: string;
  conclusion: string | null;
  detailsUrl?: string;
  source: "check_run" | "commit_status" | "workflow_run";
  completedAt?: Date;
}

export interface IPRChangedFile {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  changes: number;
}

export interface IPullRequest extends Document {
  organizationId: mongoose.Types.ObjectId;
  repositoryId: mongoose.Types.ObjectId;
  githubRepoId: number;
  installationId: number;
  githubPrId: number;
  prNumber: number;
  title: string;
  body?: string;
  state: "open" | "closed" | "merged";
  draft: boolean;
  htmlUrl: string;
  authorUsername: string;
  authorGithubUserId: string;
  authorAvatarUrl?: string;
  sourceBranch: string;
  destinationBranch: string;
  headSha: string;
  baseSha: string;
  commitCount: number;
  additions: number;
  deletions: number;
  changedFilesCount: number;
  changedFiles: IPRChangedFile[];
  mergeable: boolean | null;
  mergeableState: string;
  conflictState: ConflictState;
  ciStatus: "PASSED" | "FAILED" | "PENDING" | "NOT_CONFIGURED" | "UNKNOWN";
  checks: IPRCheckSummary[];
  approvalsCount: number;
  changesRequestedCount: number;
  reviewStatus: "PENDING" | "APPROVED" | "CHANGES_REQUESTED" | "COMMENTED";
  aiReviewStatus: "NOT_RUN" | "PENDING" | "COMPLETED" | "STALE" | "FAILED" | "DISABLED";
  latestAiReviewId?: mongoose.Types.ObjectId;
  latestConflictReportId?: mongoose.Types.ObjectId;
  securityStatus: "CLEAN" | "FINDINGS_DETECTED" | "PENDING" | "NOT_RUN";
  mergeEligibility: "ELIGIBLE" | "BLOCKED" | "MERGED" | "MONITORING_ONLY";
  mergeBlockReasons: string[];
  botCommentId?: number;
  botCheckRunId?: number;
  policyVersionEvaluated: number;
  processingDurationMs?: number;
  mergedAt?: Date;
  mergedByBot: boolean;
  mergeCommitSha?: string;
  githubCreatedAt?: Date;
  githubUpdatedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const PullRequestSchema = new Schema<IPullRequest>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
    repositoryId: { type: Schema.Types.ObjectId, ref: "Repository", required: true },
    githubRepoId: { type: Number, required: true },
    installationId: { type: Number, required: true },
    githubPrId: { type: Number, required: true },
    prNumber: { type: Number, required: true },
    title: { type: String, required: true },
    body: { type: String },
    state: { type: String, enum: ["open", "closed", "merged"], default: "open" },
    draft: { type: Boolean, default: false },
    htmlUrl: { type: String, required: true },
    authorUsername: { type: String, required: true },
    authorGithubUserId: { type: String, required: true },
    authorAvatarUrl: { type: String },
    sourceBranch: { type: String, required: true },
    destinationBranch: { type: String, required: true },
    headSha: { type: String, required: true },
    baseSha: { type: String, required: true },
    commitCount: { type: Number, default: 0 },
    additions: { type: Number, default: 0 },
    deletions: { type: Number, default: 0 },
    changedFilesCount: { type: Number, default: 0 },
    changedFiles: [
      {
        filename: String,
        status: String,
        additions: Number,
        deletions: Number,
        changes: Number,
      },
    ],
    mergeable: { type: Boolean, default: null },
    mergeableState: { type: String, default: "unknown" },
    conflictState: {
      type: String,
      enum: CONFLICT_STATES,
      default: "ANALYSIS_PENDING",
    },
    ciStatus: {
      type: String,
      enum: ["PASSED", "FAILED", "PENDING", "NOT_CONFIGURED", "UNKNOWN"],
      default: "UNKNOWN",
    },
    checks: [
      {
        name: String,
        status: String,
        conclusion: String,
        detailsUrl: String,
        source: String,
        completedAt: Date,
      },
    ],
    approvalsCount: { type: Number, default: 0 },
    changesRequestedCount: { type: Number, default: 0 },
    reviewStatus: {
      type: String,
      enum: ["PENDING", "APPROVED", "CHANGES_REQUESTED", "COMMENTED"],
      default: "PENDING",
    },
    aiReviewStatus: {
      type: String,
      enum: ["NOT_RUN", "PENDING", "COMPLETED", "STALE", "FAILED", "DISABLED"],
      default: "NOT_RUN",
    },
    latestAiReviewId: { type: Schema.Types.ObjectId, ref: "AIReview" },
    latestConflictReportId: { type: Schema.Types.ObjectId, ref: "ConflictReport" },
    securityStatus: {
      type: String,
      enum: ["CLEAN", "FINDINGS_DETECTED", "PENDING", "NOT_RUN"],
      default: "NOT_RUN",
    },
    mergeEligibility: {
      type: String,
      enum: ["ELIGIBLE", "BLOCKED", "MERGED", "MONITORING_ONLY"],
      default: "MONITORING_ONLY",
    },
    mergeBlockReasons: { type: [String], default: [] },
    botCommentId: { type: Number },
    botCheckRunId: { type: Number },
    policyVersionEvaluated: { type: Number, default: 0 },
    processingDurationMs: { type: Number },
    mergedAt: { type: Date },
    mergedByBot: { type: Boolean, default: false },
    mergeCommitSha: { type: String },
    githubCreatedAt: { type: Date },
    githubUpdatedAt: { type: Date },
  },
  { timestamps: true, collection: "pull_requests" }
);

PullRequestSchema.index({ githubRepoId: 1, prNumber: 1 }, { unique: true });
PullRequestSchema.index({ organizationId: 1, state: 1, updatedAt: -1 });
PullRequestSchema.index({ repositoryId: 1, state: 1 });
PullRequestSchema.index({ conflictState: 1 });
PullRequestSchema.index({ authorUsername: 1 });

export const PullRequestModel: Model<IPullRequest> =
  mongoose.models.PullRequest ||
  mongoose.model<IPullRequest>("PullRequest", PullRequestSchema);

