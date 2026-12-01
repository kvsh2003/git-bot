import mongoose, { Schema, type Document, type Model } from "mongoose";

export interface IAuditLog extends Document {
  actorId?: mongoose.Types.ObjectId;
  actorEmail?: string;
  actorRole?: string;
  actorType: "USER" | "SYSTEM" | "WEBHOOK" | "WORKER";
  organizationId?: mongoose.Types.ObjectId;
  action: string;
  resourceType: string;
  resourceId?: string;
  changes?: Record<string, unknown>;
  outcome: "SUCCESS" | "DENIED" | "FAILURE";
  ipAddress?: string;
  userAgent?: string;
  correlationId?: string;
  createdAt: Date;
}

const AuditLogSchema = new Schema<IAuditLog>(
  {
    actorId: { type: Schema.Types.ObjectId, ref: "User" },
    actorEmail: { type: String },
    actorRole: { type: String },
    actorType: {
      type: String,
      enum: ["USER", "SYSTEM", "WEBHOOK", "WORKER"],
      required: true,
    },
    organizationId: { type: Schema.Types.ObjectId, ref: "Organization" },
    action: { type: String, required: true },
    resourceType: { type: String, required: true },
    resourceId: { type: String },
    changes: { type: Schema.Types.Mixed },
    outcome: { type: String, enum: ["SUCCESS", "DENIED", "FAILURE"], required: true },
    ipAddress: { type: String },
    userAgent: { type: String },
    correlationId: { type: String },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: "audit_logs" }
);

AuditLogSchema.index({ createdAt: -1 });
AuditLogSchema.index({ organizationId: 1, createdAt: -1 });
AuditLogSchema.index({ action: 1, createdAt: -1 });

export const AuditLogModel: Model<IAuditLog> =
  mongoose.models.AuditLog || mongoose.model<IAuditLog>("AuditLog", AuditLogSchema);

