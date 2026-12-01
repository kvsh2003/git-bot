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
    updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true, collection: "system_settings" }
);

export const SystemSettingsModel: Model<ISystemSettings> =
  mongoose.models.SystemSettings ||
  mongoose.model<ISystemSettings>("SystemSettings", SystemSettingsSchema);

