import mongoose, { Schema, type Document, type Model } from "mongoose";
import { AUTOMATION_MODES, type AutomationMode } from "@/constants";

export interface IRepository extends Document {
  githubRepoId: number;
  organizationId: mongoose.Types.ObjectId;
  installationId: number;
  name: string;
  fullName: string;
  ownerLogin: string;
  htmlUrl: string;
  description?: string;
  visibility: "public" | "private" | "internal";
  defaultBranch: string;
  language?: string;
  technologyStack: string;
  archived: boolean;
  authorized: boolean;
  automationMode: AutomationMode;
  automationPaused: boolean;
  aiDataProcessingApproved: boolean;
  policyRuleId?: mongoose.Types.ObjectId;
  policyOnboardingStatus: "NOT_CONFIGURED" | "IN_PROGRESS" | "CONFIGURED" | "VERIFIED";
  requiredChecks: string[];
  allowedDestinationBranches: string[];
  excludedPaths: string[];
  syncState: "SYNCED" | "SYNCING" | "ERROR" | "REMOVED";
  lastSyncedAt?: Date;
  lastActivityAt?: Date;
  openPrCount: number;
  activeConflictCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const RepositorySchema = new Schema<IRepository>(
  {
    githubRepoId: { type: Number, required: true, unique: true },
    organizationId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
    installationId: { type: Number, required: true },
    name: { type: String, required: true, trim: true },
    fullName: { type: String, required: true, unique: true, trim: true },
    ownerLogin: { type: String, required: true, trim: true },
    htmlUrl: { type: String, required: true },
    description: { type: String },
    visibility: { type: String, enum: ["public", "private", "internal"], default: "private" },
    defaultBranch: { type: String, default: "main" },
    language: { type: String },
    technologyStack: { type: String, default: "Auto-detect" },
    archived: { type: Boolean, default: false },
    authorized: { type: Boolean, default: true },
    automationMode: {
      type: String,
      enum: AUTOMATION_MODES,
      default: "MONITORING_ONLY",
    },
    automationPaused: { type: Boolean, default: false },
    aiDataProcessingApproved: { type: Boolean, default: false },
    policyRuleId: { type: Schema.Types.ObjectId, ref: "AutomationRule" },
    policyOnboardingStatus: {
      type: String,
      enum: ["NOT_CONFIGURED", "IN_PROGRESS", "CONFIGURED", "VERIFIED"],
      default: "NOT_CONFIGURED",
    },
    requiredChecks: { type: [String], default: [] },
    allowedDestinationBranches: { type: [String], default: ["main"] },
    excludedPaths: { type: [String], default: [] },
    syncState: {
      type: String,
      enum: ["SYNCED", "SYNCING", "ERROR", "REMOVED"],
      default: "SYNCED",
    },
    lastSyncedAt: { type: Date },
    lastActivityAt: { type: Date },
    openPrCount: { type: Number, default: 0 },
    activeConflictCount: { type: Number, default: 0 },
  },
  { timestamps: true, collection: "repositories" }
);

RepositorySchema.index({ organizationId: 1, authorized: 1 });
RepositorySchema.index({ installationId: 1 });
RepositorySchema.index({ lastActivityAt: -1 });

export const RepositoryModel: Model<IRepository> =
  mongoose.models.Repository ||
  mongoose.model<IRepository>("Repository", RepositorySchema);

