import mongoose, { Schema, type Document, type Model } from "mongoose";
import {
  AI_RECOMMENDED_ACTIONS,
  RISK_LEVELS,
  SEVERITY_LEVELS,
  type AIRecommendedAction,
  type RiskLevel,
} from "@/constants";
import type { AIReviewFinding } from "@/types";

export interface IAIReview extends Document {
  organizationId: mongoose.Types.ObjectId;
  repositoryId: mongoose.Types.ObjectId;
  pullRequestId: mongoose.Types.ObjectId;
  prNumber: number;
  headSha: string;
  baseSha: string;
  modelName: string;
  status: "COMPLETED" | "FAILED" | "STALE" | "SKIPPED";
  summary: string;
  riskLevel: RiskLevel;
  reviewScore: number;
  findings: AIReviewFinding[];
  discardedFindingsCount: number;
  conflictExplanation: string;
  recommendedAction: AIRecommendedAction;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  latencyMs: number;
  excludedFiles: string[];
  redactedSecretsCount: number;
  errorMessage?: string;
  isStale: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const AIReviewSchema = new Schema<IAIReview>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
    repositoryId: { type: Schema.Types.ObjectId, ref: "Repository", required: true },
    pullRequestId: { type: Schema.Types.ObjectId, ref: "PullRequest", required: true },
    prNumber: { type: Number, required: true },
    headSha: { type: String, required: true },
    baseSha: { type: String, required: true },
    modelName: { type: String, required: true },
    status: {
      type: String,
      enum: ["COMPLETED", "FAILED", "STALE", "SKIPPED"],
      default: "COMPLETED",
    },
    summary: { type: String, default: "" },
    riskLevel: { type: String, enum: RISK_LEVELS, default: "LOW" },
    reviewScore: { type: Number, min: 0, max: 100, default: 0 },
    findings: [
      {
        severity: { type: String, enum: SEVERITY_LEVELS },
        category: String,
        file: String,
        line: Number,
        title: String,
        description: String,
        recommendation: String,
        suggestedCode: String,
        confidence: Number,
        validLocation: { type: Boolean, default: true },
      },
    ],
    discardedFindingsCount: { type: Number, default: 0 },
    conflictExplanation: { type: String, default: "" },
    recommendedAction: {
      type: String,
      enum: AI_RECOMMENDED_ACTIONS,
      default: "MANUAL_REVIEW",
    },
    inputTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
    totalTokens: { type: Number, default: 0 },
    estimatedCostUsd: { type: Number, default: 0 },
    latencyMs: { type: Number, default: 0 },
    excludedFiles: { type: [String], default: [] },
    redactedSecretsCount: { type: Number, default: 0 },
    errorMessage: { type: String },
    isStale: { type: Boolean, default: false },
  },
  { timestamps: true, collection: "ai_reviews" }
);

AIReviewSchema.index({ pullRequestId: 1, headSha: 1, baseSha: 1 });
AIReviewSchema.index({ organizationId: 1, createdAt: -1 });
AIReviewSchema.index({ repositoryId: 1, headSha: 1 });

export const AIReviewModel: Model<IAIReview> =
  mongoose.models.AIReview || mongoose.model<IAIReview>("AIReview", AIReviewSchema);

