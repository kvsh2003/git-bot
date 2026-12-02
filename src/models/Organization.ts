import mongoose, { Schema, type Document, type Model } from "mongoose";
import { AUTOMATION_MODES, type AutomationMode } from "@/constants";

export interface IOrganization extends Document {
  name: string;
  slug: string;
  githubOrgId: number;
  githubLogin: string;
  accountType: "Organization" | "User";
  avatarUrl?: string;
  installationIds: number[];
  defaultAutomationMode: AutomationMode;
  aiDataProcessingApproved: boolean;
  aiDataProcessingApprovedBy?: mongoose.Types.ObjectId;
  aiDataProcessingApprovedAt?: Date;
  geminiApiKeyEncrypted?: string;
  geminiDailyRequestLimit?: number;
  geminiDailyTokenLimit?: number;
  status: "ACTIVE" | "SUSPENDED" | "DISCONNECTED";
  lastSyncedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const OrganizationSchema = new Schema<IOrganization>(
  {
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    githubOrgId: { type: Number, required: true, unique: true },
    githubLogin: { type: String, required: true, trim: true },
    accountType: { type: String, enum: ["Organization", "User"], default: "Organization" },
    avatarUrl: { type: String },
    installationIds: { type: [Number], default: [] },
    defaultAutomationMode: {
      type: String,
      enum: AUTOMATION_MODES,
      default: "MONITORING_ONLY",
    },
    aiDataProcessingApproved: { type: Boolean, default: false },
    aiDataProcessingApprovedBy: { type: Schema.Types.ObjectId, ref: "User" },
    aiDataProcessingApprovedAt: { type: Date },
    geminiApiKeyEncrypted: { type: String, select: false },
    geminiDailyRequestLimit: { type: Number },
    geminiDailyTokenLimit: { type: Number },
    status: {
      type: String,
      enum: ["ACTIVE", "SUSPENDED", "DISCONNECTED"],
      default: "ACTIVE",
    },
    lastSyncedAt: { type: Date },
  },
  { timestamps: true, collection: "organizations" }
);

OrganizationSchema.index({ githubLogin: 1 });
OrganizationSchema.index({ status: 1 });

export const OrganizationModel: Model<IOrganization> =
  mongoose.models.Organization ||
  mongoose.model<IOrganization>("Organization", OrganizationSchema);

