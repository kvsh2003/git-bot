import mongoose, { Schema, type Document, type Model } from "mongoose";

export interface IDeveloper extends Document {
  organizationId: mongoose.Types.ObjectId;
  userId?: mongoose.Types.ObjectId;
  name: string;
  githubUsername: string;
  githubUserId?: string;
  avatarUrl?: string;
  verifiedEmail?: string;
  emailVerified: boolean;
  emailSource: "STAFF_PROFILE" | "ADMIN_MAPPING" | "AUTHORIZED_VERIFIED" | "UNAVAILABLE";
  repositoryIds: mongoose.Types.ObjectId[];
  notificationPreferences: {
    emailEnabled: boolean;
    onConflict: boolean;
    onCiFailure: boolean;
    onSecurityFinding: boolean;
    onChangesRequested: boolean;
    onMergeEligible: boolean;
    onAutoMerge: boolean;
  };
  stats: {
    totalPrs: number;
    mergedPrs: number;
    conflictedPrs: number;
    lastPrAt?: Date;
  };
  createdAt: Date;
  updatedAt: Date;
}

const DeveloperSchema = new Schema<IDeveloper>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User" },
    name: { type: String, required: true, trim: true },
    githubUsername: { type: String, required: true, trim: true },
    githubUserId: { type: String, trim: true },
    avatarUrl: { type: String },
    verifiedEmail: { type: String, lowercase: true, trim: true },
    emailVerified: { type: Boolean, default: false },
    emailSource: {
      type: String,
      enum: ["STAFF_PROFILE", "ADMIN_MAPPING", "AUTHORIZED_VERIFIED", "UNAVAILABLE"],
      default: "UNAVAILABLE",
    },
    repositoryIds: [{ type: Schema.Types.ObjectId, ref: "Repository" }],
    notificationPreferences: {
      emailEnabled: { type: Boolean, default: true },
      onConflict: { type: Boolean, default: true },
      onCiFailure: { type: Boolean, default: true },
      onSecurityFinding: { type: Boolean, default: true },
      onChangesRequested: { type: Boolean, default: true },
      onMergeEligible: { type: Boolean, default: true },
      onAutoMerge: { type: Boolean, default: true },
    },
    stats: {
      totalPrs: { type: Number, default: 0 },
      mergedPrs: { type: Number, default: 0 },
      conflictedPrs: { type: Number, default: 0 },
      lastPrAt: { type: Date },
    },
  },
  { timestamps: true, collection: "developers" }
);

DeveloperSchema.index({ organizationId: 1, githubUsername: 1 }, { unique: true });
DeveloperSchema.index({ githubUserId: 1 });

export const DeveloperModel: Model<IDeveloper> =
  mongoose.models.Developer || mongoose.model<IDeveloper>("Developer", DeveloperSchema);

