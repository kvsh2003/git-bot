import mongoose, { Schema, type Document, type Model } from "mongoose";

export interface IAIUsage extends Document {
  organizationId: mongoose.Types.ObjectId;
  repositoryId: mongoose.Types.ObjectId;
  pullRequestId?: mongoose.Types.ObjectId;
  modelName: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  latencyMs: number;
  outcome: "SUCCESS" | "FAILED" | "RATE_LIMITED" | "TIMEOUT" | "CACHED";
  errorMessage?: string;
  dateBucket: string; // YYYY-MM-DD UTC
  createdAt: Date;
}

const AIUsageSchema = new Schema<IAIUsage>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
    repositoryId: { type: Schema.Types.ObjectId, ref: "Repository", required: true },
    pullRequestId: { type: Schema.Types.ObjectId, ref: "PullRequest" },
    modelName: { type: String, required: true },
    inputTokens: { type: Number, default: 0 },
    outputTokens: { type: Number, default: 0 },
    totalTokens: { type: Number, default: 0 },
    estimatedCostUsd: { type: Number, default: 0 },
    latencyMs: { type: Number, default: 0 },
    outcome: {
      type: String,
      enum: ["SUCCESS", "FAILED", "RATE_LIMITED", "TIMEOUT", "CACHED"],
      required: true,
    },
    errorMessage: { type: String },
    dateBucket: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: "ai_usage" }
);

AIUsageSchema.index({ dateBucket: 1, organizationId: 1 });
AIUsageSchema.index({ createdAt: -1 });

export const AIUsageModel: Model<IAIUsage> =
  mongoose.models.AIUsage || mongoose.model<IAIUsage>("AIUsage", AIUsageSchema);

