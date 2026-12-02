import mongoose, { Schema, type Document, type Model } from "mongoose";

export interface ISystemSettings extends Document {
  key: string;
  globalAutomationEnabled: boolean;
  emergencyKillSwitch: boolean;
  emergencyKillSwitchReason?: string;
  emergencyKillSwitchActivatedAt?: Date;
  emergencyKillSwitchActivatedBy?: mongoose.Types.ObjectId;
  aiReviewGlobalEnabled: boolean;
  autoMergeGlobalEnabled: boolean;
  emailNotificationsGlobalEnabled: boolean;
  defaultTimezone: string;
  webhookRetentionDays: number;
  auditLogRetentionDays: number;
  aiDailyTokenLimit: number;
  aiCostPer1kInputTokensUsd: number;
  aiCostPer1kOutputTokensUsd: number;
  maintenanceMode: boolean;
  workerHeartbeatAt?: Date;
  workerInstanceId?: string;
  lastWebhookProcessedAt?: Date;
  lastReconciliationAt?: Date;
  lastReconciliationSummary?: Record<string, unknown>;
  githubActionsDispatch?: {
    dateBucket: string; // YYYY-MM-DD UTC
    runsToday: number;
    monthBucket: string; // YYYY-MM UTC
    runsThisMonth: number;
    estimatedMinutesThisMonth: number;
    lastDispatchedAt?: Date;
    lastDispatchStatus?: "DISPATCHED" | "COALESCED" | "BUDGET_EXHAUSTED" | "FAILED" | "SKIPPED";
    lastDispatchError?: string;
    lastWorkerCompletedAt?: Date;
    lastWorkerSummary?: Record<string, unknown>;
  };
  freeTierLimits?: {
    freeTierMode: boolean;
    maxDailyWorkerRuns: number;
    maxDailyGeminiRequests: number;
    maxDailyEmails: number;
    githubActionsMonthlyMinutesBudget: number;
    mongodbStorageSoftLimitMb: number;
  };
  updatedBy?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const SystemSettingsSchema = new Schema<ISystemSettings>(
  {
    key: { type: String, required: true, unique: true, default: "global" },
    globalAutomationEnabled: { type: Boolean, default: true },
    emergencyKillSwitch: { type: Boolean, default: false },
    emergencyKillSwitchReason: { type: String },
    emergencyKillSwitchActivatedAt: { type: Date },
    emergencyKillSwitchActivatedBy: { type: Schema.Types.ObjectId, ref: "User" },
    aiReviewGlobalEnabled: { type: Boolean, default: false },
    autoMergeGlobalEnabled: { type: Boolean, default: false },
    emailNotificationsGlobalEnabled: { type: Boolean, default: false },
    defaultTimezone: { type: String, default: "Asia/Tokyo" },
    webhookRetentionDays: { type: Number, default: 30 },
    auditLogRetentionDays: { type: Number, default: 365 },
    aiDailyTokenLimit: { type: Number, default: 100000 },
    aiCostPer1kInputTokensUsd: { type: Number, default: 0.00015 },
    aiCostPer1kOutputTokensUsd: { type: Number, default: 0.0006 },
    maintenanceMode: { type: Boolean, default: false },
    workerHeartbeatAt: { type: Date },
    workerInstanceId: { type: String },
    lastWebhookProcessedAt: { type: Date },
    lastReconciliationAt: { type: Date },
    lastReconciliationSummary: { type: Schema.Types.Mixed },
    githubActionsDispatch: {
      dateBucket: { type: String },
      runsToday: { type: Number, default: 0 },
      monthBucket: { type: String },
      runsThisMonth: { type: Number, default: 0 },
      estimatedMinutesThisMonth: { type: Number, default: 0 },
      lastDispatchedAt: { type: Date },
      lastDispatchStatus: { type: String },
      lastDispatchError: { type: String },
      lastWorkerCompletedAt: { type: Date },
      lastWorkerSummary: { type: Schema.Types.Mixed },
    },
    freeTierLimits: {
      freeTierMode: { type: Boolean, default: true },
      maxDailyWorkerRuns: { type: Number, default: 20 },
      maxDailyGeminiRequests: { type: Number, default: 200 },
      maxDailyEmails: { type: Number, default: 100 },
      githubActionsMonthlyMinutesBudget: { type: Number, default: 1800 },
      mongodbStorageSoftLimitMb: { type: Number, default: 450 },
    },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true, collection: "system_settings" }
);

export const SystemSettingsModel: Model<ISystemSettings> =
  mongoose.models.SystemSettings ||
  mongoose.model<ISystemSettings>("SystemSettings", SystemSettingsSchema);

