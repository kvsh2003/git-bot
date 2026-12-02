import mongoose, { Schema, type Document, type Model } from "mongoose";

export interface IWebhookEvent extends Document {
  deliveryId: string;
  eventType: string;
  action?: string;
  installationId?: number;
  organizationId?: mongoose.Types.ObjectId;
  repositoryFullName?: string;
  githubRepoId?: number;
  signatureVerified: boolean;
  payload: Record<string, unknown>;
  status: "RECEIVED" | "QUEUED" | "PROCESSED" | "FAILED" | "IGNORED";
  publishedToQueue: boolean;
  publishedAt?: Date;
  queueMessageId?: string | null;
  retryCount: number;
  lastError?: string;
  processedAt?: Date;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const WebhookEventSchema = new Schema<IWebhookEvent>(
  {
    deliveryId: { type: String, required: true, unique: true },
    eventType: { type: String, required: true },
    action: { type: String },
    installationId: { type: Number },
    organizationId: { type: Schema.Types.ObjectId, ref: "Organization" },
    repositoryFullName: { type: String },
    githubRepoId: { type: Number },
    signatureVerified: { type: Boolean, required: true, default: false },
    payload: { type: Schema.Types.Mixed, required: true },
    status: {
      type: String,
      enum: ["RECEIVED", "QUEUED", "PROCESSED", "FAILED", "IGNORED"],
      default: "RECEIVED",
    },
    publishedToQueue: { type: Boolean, default: false },
    publishedAt: { type: Date },
    queueMessageId: { type: String, default: null },
    retryCount: { type: Number, default: 0 },
    lastError: { type: String },
    processedAt: { type: Date },
    expiresAt: {
      type: Date,
      default: () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    },
  },
  { timestamps: true, collection: "webhook_events" }
);

WebhookEventSchema.index({ status: 1, createdAt: -1 });
WebhookEventSchema.index({ eventType: 1, createdAt: -1 });
WebhookEventSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const WebhookEventModel: Model<IWebhookEvent> =
  mongoose.models.WebhookEvent ||
  mongoose.model<IWebhookEvent>("WebhookEvent", WebhookEventSchema);

