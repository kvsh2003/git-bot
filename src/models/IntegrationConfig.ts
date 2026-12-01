import mongoose, { Schema, type Document, type Model } from "mongoose";

export interface IIntegrationConfig extends Document {
  provider: "GITHUB_APP" | "GEMINI_AI" | "SMTP" | "MONGODB";
  enabled: boolean;
  configured: boolean;
  healthStatus: "HEALTHY" | "DEGRADED" | "UNHEALTHY" | "UNCONFIGURED";
  lastCheckedAt?: Date;
  lastError?: string;
  metadata: Record<string, unknown>;
  secretRefs: string[];
  updatedBy?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const IntegrationConfigSchema = new Schema<IIntegrationConfig>(
  {
    provider: {
      type: String,
      enum: ["GITHUB_APP", "GEMINI_AI", "SMTP", "MONGODB"],
      required: true,
      unique: true,
    },
    enabled: { type: Boolean, default: false },
    configured: { type: Boolean, default: false },
    healthStatus: {
      type: String,
      enum: ["HEALTHY", "DEGRADED", "UNHEALTHY", "UNCONFIGURED"],
      default: "UNCONFIGURED",
    },
    lastCheckedAt: { type: Date },
    lastError: { type: String },
    metadata: { type: Schema.Types.Mixed, default: {} },
    secretRefs: { type: [String], default: [] },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true, collection: "integration_configs" }
);

export const IntegrationConfigModel: Model<IIntegrationConfig> =
  mongoose.models.IntegrationConfig ||
  mongoose.model<IIntegrationConfig>("IntegrationConfig", IntegrationConfigSchema);

