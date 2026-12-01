import mongoose, { Schema, type Document, type Model } from "mongoose";
import { SEVERITY_LEVELS, type SeverityLevel } from "@/constants";

export interface ISecurityFinding extends Document {
  organizationId: mongoose.Types.ObjectId;
  repositoryId: mongoose.Types.ObjectId;
  pullRequestId: mongoose.Types.ObjectId;
  prNumber: number;
  headSha: string;
  source: "DETERMINISTIC_SECRET_SCAN" | "DETERMINISTIC_STATIC_RULE" | "DEPENDENCY_SCAN" | "AI_ADVISORY";
  ruleId: string;
  findingType: "SECRET_EXPOSURE" | "VULNERABILITY" | "INSECURE_PATTERN" | "DEPENDENCY" | "CONFIGURATION";
  severity: SeverityLevel;
  title: string;
  description: string;
  file: string;
  line: number;
  recommendation: string;
  remediationStatus: "OPEN" | "ACKNOWLEDGED" | "RESOLVED" | "FALSE_POSITIVE";
  resolvedBy?: mongoose.Types.ObjectId;
  resolvedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const SecurityFindingSchema = new Schema<ISecurityFinding>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
    repositoryId: { type: Schema.Types.ObjectId, ref: "Repository", required: true },
    pullRequestId: { type: Schema.Types.ObjectId, ref: "PullRequest", required: true },
    prNumber: { type: Number, required: true },
    headSha: { type: String, required: true },
    source: {
      type: String,
      enum: [
        "DETERMINISTIC_SECRET_SCAN",
        "DETERMINISTIC_STATIC_RULE",
        "DEPENDENCY_SCAN",
        "AI_ADVISORY",
      ],
      required: true,
    },
    ruleId: { type: String, required: true },
    findingType: {
      type: String,
      enum: ["SECRET_EXPOSURE", "VULNERABILITY", "INSECURE_PATTERN", "DEPENDENCY", "CONFIGURATION"],
      required: true,
    },
    severity: { type: String, enum: SEVERITY_LEVELS, required: true },
    title: { type: String, required: true },
    description: { type: String, required: true },
    file: { type: String, required: true },
    line: { type: Number, default: 0 },
    recommendation: { type: String, default: "" },
    remediationStatus: {
      type: String,
      enum: ["OPEN", "ACKNOWLEDGED", "RESOLVED", "FALSE_POSITIVE"],
      default: "OPEN",
    },
    resolvedBy: { type: Schema.Types.ObjectId, ref: "User" },
    resolvedAt: { type: Date },
  },
  { timestamps: true, collection: "security_findings" }
);

SecurityFindingSchema.index({ organizationId: 1, remediationStatus: 1, severity: 1 });
SecurityFindingSchema.index({ pullRequestId: 1, headSha: 1 });

export const SecurityFindingModel: Model<ISecurityFinding> =
  mongoose.models.SecurityFinding ||
  mongoose.model<ISecurityFinding>("SecurityFinding", SecurityFindingSchema);

