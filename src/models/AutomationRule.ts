import mongoose, { Schema, type Document, type Model } from "mongoose";
import {
  AUTOMATION_MODES,
  MERGE_METHODS,
  SEVERITY_LEVELS,
  type AutomationMode,
  type MergeMethod,
  type SeverityLevel,
} from "@/constants";

export interface IAutomationRule extends Document {
  name: string;
  scope: "GLOBAL" | "ORGANIZATION" | "REPOSITORY";
  organizationId?: mongoose.Types.ObjectId;
  repositoryId?: mongoose.Types.ObjectId;
  enabled: boolean;
  automationMode: AutomationMode;
  allowedDestinationBranches: string[];
  requiredChecks: string[];
  requiredApprovals: number;
  requireAiReview: boolean;
  blockOnSecuritySeverity: SeverityLevel;
  allowedMergeMethods: MergeMethod[];
  maxPrChangedFiles: number;
  maxPrChangedLines: number;
  autoMergeApprovedByAdmin: boolean;
  autoMergeApprovedBy?: mongoose.Types.ObjectId;
  autoMergeApprovedAt?: Date;
  notifyOnConflict: boolean;
  notifyOnCiFailure: boolean;
  notifyOnSecurityFinding: boolean;
  notifyOnMergeEligible: boolean;
  notifyOnAutoMerge: boolean;
  version: number;
  updatedBy?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const AutomationRuleSchema = new Schema<IAutomationRule>(
  {
    name: { type: String, required: true, trim: true },
    scope: { type: String, enum: ["GLOBAL", "ORGANIZATION", "REPOSITORY"], required: true },
    organizationId: { type: Schema.Types.ObjectId, ref: "Organization" },
    repositoryId: { type: Schema.Types.ObjectId, ref: "Repository" },
    enabled: { type: Boolean, default: true },
    automationMode: {
      type: String,
      enum: AUTOMATION_MODES,
      default: "MONITORING_ONLY",
    },
    allowedDestinationBranches: { type: [String], default: ["main"] },
    requiredChecks: { type: [String], default: [] },
    requiredApprovals: { type: Number, default: 1, min: 0 },
    requireAiReview: { type: Boolean, default: false },
    blockOnSecuritySeverity: { type: String, enum: SEVERITY_LEVELS, default: "HIGH" },
    allowedMergeMethods: { type: [String], enum: MERGE_METHODS, default: ["squash"] },
    maxPrChangedFiles: { type: Number, default: 100 },
    maxPrChangedLines: { type: Number, default: 2500 },
    autoMergeApprovedByAdmin: { type: Boolean, default: false },
    autoMergeApprovedBy: { type: Schema.Types.ObjectId, ref: "User" },
    autoMergeApprovedAt: { type: Date },
    notifyOnConflict: { type: Boolean, default: true },
    notifyOnCiFailure: { type: Boolean, default: true },
    notifyOnSecurityFinding: { type: Boolean, default: true },
    notifyOnMergeEligible: { type: Boolean, default: true },
    notifyOnAutoMerge: { type: Boolean, default: true },
    version: { type: Number, default: 1 },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true, collection: "automation_rules" }
);

AutomationRuleSchema.index({ scope: 1, organizationId: 1, repositoryId: 1 });

export const AutomationRuleModel: Model<IAutomationRule> =
  mongoose.models.AutomationRule ||
  mongoose.model<IAutomationRule>("AutomationRule", AutomationRuleSchema);

