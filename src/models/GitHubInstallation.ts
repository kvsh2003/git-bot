import mongoose, { Schema, type Document, type Model } from "mongoose";

export interface IGitHubInstallation extends Document {
  installationId: number;
  organizationId: mongoose.Types.ObjectId;
  accountId: number;
  accountLogin: string;
  accountType: "Organization" | "User";
  repositorySelection: "all" | "selected";
  permissions: Record<string, string>;
  events: string[];
  status: "ACTIVE" | "SUSPENDED" | "DELETED";
  suspendedAt?: Date;
  suspendedBy?: string;
  lastSyncedAt?: Date;
  lastSyncError?: string;
  createdAt: Date;
  updatedAt: Date;
}

const GitHubInstallationSchema = new Schema<IGitHubInstallation>(
  {
    installationId: { type: Number, required: true, unique: true },
    organizationId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
    accountId: { type: Number, required: true },
    accountLogin: { type: String, required: true, trim: true },
    accountType: { type: String, enum: ["Organization", "User"], required: true },
    repositorySelection: { type: String, enum: ["all", "selected"], default: "selected" },
    permissions: { type: Schema.Types.Mixed, default: {} },
    events: { type: [String], default: [] },
    status: {
      type: String,
      enum: ["ACTIVE", "SUSPENDED", "DELETED"],
      default: "ACTIVE",
    },
    suspendedAt: { type: Date },
    suspendedBy: { type: String },
    lastSyncedAt: { type: Date },
    lastSyncError: { type: String },
  },
  { timestamps: true, collection: "github_installations" }
);

GitHubInstallationSchema.index({ organizationId: 1, status: 1 });
GitHubInstallationSchema.index({ accountId: 1 });

export const GitHubInstallationModel: Model<IGitHubInstallation> =
  mongoose.models.GitHubInstallation ||
  mongoose.model<IGitHubInstallation>("GitHubInstallation", GitHubInstallationSchema);

