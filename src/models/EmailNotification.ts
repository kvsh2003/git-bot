import mongoose, { Schema, type Document, type Model } from "mongoose";

export type EmailTemplateType =
  | "MERGE_CONFLICT"
  | "AI_REVIEW_REPORT"
  | "CI_FAILURE"
  | "SECURITY_FINDINGS"
  | "CHANGES_REQUESTED"
  | "MERGE_ELIGIBLE"
  | "AUTO_MERGE_SUCCEEDED"
  | "AUTO_MERGE_FAILED";

export interface IEmailNotification extends Document {
  organizationId: mongoose.Types.ObjectId;
  repositoryId?: mongoose.Types.ObjectId;
  pullRequestId?: mongoose.Types.ObjectId;
  developerId?: mongoose.Types.ObjectId;
  recipientUsername: string;
  recipientEmail?: string;
  templateType: EmailTemplateType;
  deduplicationKey: string;
  subject: string;
  status: "PENDING" | "SENT" | "FAILED" | "UNAVAILABLE" | "SKIPPED";
  messageId?: string;
  retryCount: number;
  errorMessage?: string;
  sentAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const EmailNotificationSchema = new Schema<IEmailNotification>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
    repositoryId: { type: Schema.Types.ObjectId, ref: "Repository" },
    pullRequestId: { type: Schema.Types.ObjectId, ref: "PullRequest" },
    developerId: { type: Schema.Types.ObjectId, ref: "Developer" },
    recipientUsername: { type: String, required: true },
    recipientEmail: { type: String },
    templateType: {
      type: String,
      enum: [
        "MERGE_CONFLICT",
        "AI_REVIEW_REPORT",
        "CI_FAILURE",
        "SECURITY_FINDINGS",
        "CHANGES_REQUESTED",
        "MERGE_ELIGIBLE",
        "AUTO_MERGE_SUCCEEDED",
        "AUTO_MERGE_FAILED",
      ],
      required: true,
    },
    deduplicationKey: { type: String, required: true, unique: true },
    subject: { type: String, required: true },
    status: {
      type: String,
      enum: ["PENDING", "SENT", "FAILED", "UNAVAILABLE", "SKIPPED"],
      default: "PENDING",
    },
    messageId: { type: String },
    retryCount: { type: Number, default: 0 },
    errorMessage: { type: String },
    sentAt: { type: Date },
  },
  { timestamps: true, collection: "email_notifications" }
);

EmailNotificationSchema.index({ organizationId: 1, createdAt: -1 });
EmailNotificationSchema.index({ status: 1 });

export const EmailNotificationModel: Model<IEmailNotification> =
  mongoose.models.EmailNotification ||
  mongoose.model<IEmailNotification>("EmailNotification", EmailNotificationSchema);

