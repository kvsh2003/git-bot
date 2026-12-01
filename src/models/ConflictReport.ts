import mongoose, { Schema, type Document, type Model } from "mongoose";
import { CONFLICT_STATES, type ConflictState } from "@/constants";

export interface IConflictingFileDetail {
  path: string;
  conflictType: "CONTENT" | "MODIFY_DELETE" | "ADD_ADD" | "RENAME" | "UNKNOWN";
  sectionsCount: number;
  sampleSnippet?: string;
}

export interface IConflictReport extends Document {
  organizationId: mongoose.Types.ObjectId;
  repositoryId: mongoose.Types.ObjectId;
  pullRequestId: mongoose.Types.ObjectId;
  prNumber: number;
  headSha: string;
  baseSha: string;
  sourceBranch: string;
  destinationBranch: string;
  state: ConflictState;
  githubMergeable: boolean | null;
  githubMergeableState: string;
  deepAnalysisAttempted: boolean;
  deepAnalysisSucceeded: boolean;
  conflictingFiles: IConflictingFileDetail[];
  diagnostics: string;
  suggestedResolution: string;
  isStale: boolean;
  analyzedAt: Date;
  resolvedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const ConflictReportSchema = new Schema<IConflictReport>(
  {
    organizationId: { type: Schema.Types.ObjectId, ref: "Organization", required: true },
    repositoryId: { type: Schema.Types.ObjectId, ref: "Repository", required: true },
    pullRequestId: { type: Schema.Types.ObjectId, ref: "PullRequest", required: true },
    prNumber: { type: Number, required: true },
    headSha: { type: String, required: true },
    baseSha: { type: String, required: true },
    sourceBranch: { type: String, required: true },
    destinationBranch: { type: String, required: true },
    state: { type: String, enum: CONFLICT_STATES, required: true },
    githubMergeable: { type: Boolean, default: null },
    githubMergeableState: { type: String, default: "unknown" },
    deepAnalysisAttempted: { type: Boolean, default: false },
    deepAnalysisSucceeded: { type: Boolean, default: false },
    conflictingFiles: [
      {
        path: { type: String, required: true },
        conflictType: {
          type: String,
          enum: ["CONTENT", "MODIFY_DELETE", "ADD_ADD", "RENAME", "UNKNOWN"],
          default: "CONTENT",
        },
        sectionsCount: { type: Number, default: 0 },
        sampleSnippet: { type: String },
      },
    ],
    diagnostics: { type: String, default: "" },
    suggestedResolution: { type: String, default: "" },
    isStale: { type: Boolean, default: false },
    analyzedAt: { type: Date, default: Date.now },
    resolvedAt: { type: Date },
  },
  { timestamps: true, collection: "conflict_reports" }
);

ConflictReportSchema.index({ pullRequestId: 1, headSha: 1, baseSha: 1 });
ConflictReportSchema.index({ organizationId: 1, state: 1, createdAt: -1 });

export const ConflictReportModel: Model<IConflictReport> =
  mongoose.models.ConflictReport ||
  mongoose.model<IConflictReport>("ConflictReport", ConflictReportSchema);

