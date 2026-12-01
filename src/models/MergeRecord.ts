import mongoose, { Schema, type Document, type Model } from "mongoose";
import { MERGE_METHODS, type MergeMethod } from "@/constants";

export interface IMergeRecord extends Document {
  organizationId: mongoose.Types.ObjectId;
  repositoryId: mongoose.Types.ObjectId;
  pullRequestId: mongoose.Types.ObjectId;
  prNumber: number;
  expectedHeadSha: string;
  mergeCommitSha?: string;
  mergeMethod: MergeMethod;
  triggeredBy: "AUTO_MERGE_ENGINE" | "MANUAL_DASHBOARD";
  actorId?: mongoose.Types.ObjectId;
  botIdentity: string;
  policyRuleId?: mongoose.Types.ObjectId;
  policyVersion: number;
  status: "SUCCESS" | "FAILED" | "REJECTED_BY_POLICY" | "QUEUED_NATIVE";
  errorCode?: string;
  errorMessage?: string;
  attemptedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const MergeRecordSchema = new Schema<IMergeRecord>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
    repositoryId: { type: Schema.Types.ObjectId, ref: "Repository", required: true },
    pullRequestId: { type: Schema.Types.ObjectId, ref: "PullRequest", required: true },
    prNumber: { type: Number, required: true },
    expectedHeadSha: { type: String, required: true },
    mergeCommitSha: { type: String },
    mergeMethod: { type: String, enum: MERGE_METHODS, required: true },
    triggeredBy: {
      type: String,
      enum: ["AUTO_MERGE_ENGINE", "MANUAL_DASHBOARD"],
      required: true,
    },
    actorId: { type: Schema.Types.ObjectId, ref: "User" },
    botIdentity: { type: String, default: "kaishi-ai-devops[bot]" },
    policyRuleId: { type: Schema.Types.ObjectId, ref: "AutomationRule" },
    policyVersion: { type: Number, default: 1 },
    status: {
      type: String,
      enum: ["SUCCESS", "FAILED", "REJECTED_BY_POLICY", "QUEUED_NATIVE"],
      required: true,
    },
    errorCode: { type: String },
    errorMessage: { type: String },
    attemptedAt: { type: Date, default: Date.now },
  },
  { timestamps: true, collection: "merge_records" }
);

MergeRecordSchema.index({ pullRequestId: 1, attemptedAt: -1 });
MergeRecordSchema.index({ organizationId: 1, status: 1, createdAt: -1 });

export const MergeRecordModel: Model<IMergeRecord> =
  mongoose.models.MergeRecord ||
  mongoose.model<IMergeRecord>("MergeRecord", MergeRecordSchema);

