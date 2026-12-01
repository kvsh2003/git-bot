import mongoose, { Schema, type Document, type Model } from "mongoose";

export interface IActivityLog extends Document {
  organizationId?: mongoose.Types.ObjectId;
  repositoryId?: mongoose.Types.ObjectId;
  pullRequestId?: mongoose.Types.ObjectId;
  category:
    | "PULL_REQUEST"
    | "CONFLICT"
    | "AI_REVIEW"
    | "SECURITY"
    | "MERGE"
    | "CI"
    | "EMAIL"
    | "SYNC"
    | "SYSTEM";
  severity: "INFO" | "WARNING" | "ERROR" | "SUCCESS";
  title: string;
  description: string;
  metadata?: Record<string, unknown>;
  createdAt: Date;
}

const ActivityLogSchema = new Schema<IActivityLog>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: "Organization" },
    repositoryId: { type: Schema.Types.ObjectId, ref: "Repository" },
    pullRequestId: { type: Schema.Types.ObjectId, ref: "PullRequest" },
    category: {
      type: String,
      enum: [
        "PULL_REQUEST",
        "CONFLICT",
        "AI_REVIEW",
        "SECURITY",
        "MERGE",
        "CI",
        "EMAIL",
        "SYNC",
        "SYSTEM",
      ],
      required: true,
    },
    severity: {
      type: String,
      enum: ["INFO", "WARNING", "ERROR", "SUCCESS"],
      default: "INFO",
    },
    title: { type: String, required: true },
    description: { type: String, required: true },
    metadata: { type: Schema.Types.Mixed },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: "activity_logs" }
);

ActivityLogSchema.index({ createdAt: -1 });
ActivityLogSchema.index({ organizationId: 1, createdAt: -1 });

export const ActivityLogModel: Model<IActivityLog> =
  mongoose.models.ActivityLog ||
  mongoose.model<IActivityLog>("ActivityLog", ActivityLogSchema);

