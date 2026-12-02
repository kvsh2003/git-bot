import mongoose, { Schema, type Document, type Model } from "mongoose";
import { JOB_STATUSES, JOB_TYPES, type JobStatus, type JobType } from "@/constants";

export interface IBackgroundJob extends Document {
  type: JobType;
  status: JobStatus;
  priority: number;
  idempotencyKey: string;
  lockKey?: string;
  processor: "github-actions" | "vercel" | "mongo_worker";
  queueTopic?: string;
  queueMessageId?: string | null;
  publishedToQueue: boolean;
  publishedAt?: Date;
  publishAttempts: number;
  organizationId?: mongoose.Types.ObjectId;
  repositoryId?: mongoose.Types.ObjectId;
  pullRequestId?: mongoose.Types.ObjectId;
  payload: Record<string, unknown>;
  attempts: number;
  maxAttempts: number;
  nextRunAt: Date;
  leaseOwner?: string;
  leaseExpiresAt?: Date;
  heartbeatAt?: Date;
  startedAt?: Date;
  completedAt?: Date;
  durationMs?: number;
  timeoutMs: number;
  result?: Record<string, unknown>;
  lastError?: string;
  errorHistory: Array<{
    attempt: number;
    message: string;
    at: Date;
  }>;
  correlationId?: string;
  createdAt: Date;
  updatedAt: Date;
}

const BackgroundJobSchema = new Schema<IBackgroundJob>(
  {
    type: { type: String, enum: JOB_TYPES, required: true },
    status: { type: String, enum: JOB_STATUSES, default: "PENDING", required: true },
    priority: { type: Number, default: 50 }, // Higher runs sooner
    idempotencyKey: { type: String, required: true, unique: true },
    lockKey: { type: String },
    processor: {
      type: String,
      enum: ["github-actions", "vercel", "mongo_worker"],
      default: "github-actions",
    },
    queueTopic: { type: String },
    queueMessageId: { type: String, default: null },
    publishedToQueue: { type: Boolean, default: false },
    publishedAt: { type: Date },
    publishAttempts: { type: Number, default: 0 },
    organizationId: { type: Schema.Types.ObjectId, ref: "Organization" },
    repositoryId: { type: Schema.Types.ObjectId, ref: "Repository" },
    pullRequestId: { type: Schema.Types.ObjectId, ref: "PullRequest" },
    payload: { type: Schema.Types.Mixed, default: {} },
    attempts: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 5 },
    nextRunAt: { type: Date, default: Date.now },
    leaseOwner: { type: String },
    leaseExpiresAt: { type: Date },
    heartbeatAt: { type: Date },
    startedAt: { type: Date },
    completedAt: { type: Date },
    durationMs: { type: Number },
    timeoutMs: { type: Number, default: 120_000 },
    result: { type: Schema.Types.Mixed },
    lastError: { type: String },
    errorHistory: [
      {
        attempt: Number,
        message: String,
        at: Date,
      },
    ],
    correlationId: { type: String },
  },
  { timestamps: true, collection: "background_jobs" }
);

BackgroundJobSchema.index({ status: 1, priority: -1, nextRunAt: 1 });
BackgroundJobSchema.index({ status: 1, publishedToQueue: 1, nextRunAt: 1 });
BackgroundJobSchema.index({ status: 1, leaseExpiresAt: 1 });
BackgroundJobSchema.index({ lockKey: 1, status: 1 });
BackgroundJobSchema.index({ organizationId: 1, createdAt: -1 });

export const BackgroundJobModel: Model<IBackgroundJob> =
  mongoose.models.BackgroundJob ||
  mongoose.model<IBackgroundJob>("BackgroundJob", BackgroundJobSchema);

