import mongoose from "mongoose";
import { AuditLogModel, ActivityLogModel } from "@/models";
import { logger } from "@/lib/logger";
import type { SessionUser } from "@/types";

export interface RecordAuditInput {
  actor?: SessionUser | null;
  actorType?: "USER" | "SYSTEM" | "WEBHOOK" | "WORKER";
  organizationId?: string | mongoose.Types.ObjectId;
  action: string;
  resourceType: string;
  resourceId?: string;
  changes?: Record<string, unknown>;
  outcome: "SUCCESS" | "DENIED" | "FAILURE";
  ipAddress?: string;
  userAgent?: string;
  correlationId?: string;
}

export async function recordAuditLog(input: RecordAuditInput): Promise<void> {
  try {
    await AuditLogModel.create({
      actorId:
        input.actor?.id && mongoose.Types.ObjectId.isValid(input.actor.id)
          ? new mongoose.Types.ObjectId(input.actor.id)
          : undefined,
      actorEmail: input.actor?.email,
      actorRole: input.actor?.role,
      actorType: input.actorType || (input.actor ? "USER" : "SYSTEM"),
      organizationId:
        input.organizationId &&
        mongoose.Types.ObjectId.isValid(input.organizationId.toString())
          ? new mongoose.Types.ObjectId(input.organizationId.toString())
          : undefined,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      changes: input.changes,
      outcome: input.outcome,
      ipAddress: input.ipAddress,
      userAgent: input.userAgent,
      correlationId: input.correlationId,
    });
  } catch (err) {
    logger.error(
      { err: err instanceof Error ? err.message : String(err), action: input.action },
      "Failed to write audit log"
    );
  }
}

export interface RecordActivityInput {
  organizationId?: string | mongoose.Types.ObjectId;
  repositoryId?: string | mongoose.Types.ObjectId;
  pullRequestId?: string | mongoose.Types.ObjectId;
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
  severity?: "INFO" | "WARNING" | "ERROR" | "SUCCESS";
  title: string;
  description: string;
  metadata?: Record<string, unknown>;
}

export async function recordActivityLog(input: RecordActivityInput): Promise<void> {
  try {
    await ActivityLogModel.create({
      organizationId: input.organizationId,
      repositoryId: input.repositoryId,
      pullRequestId: input.pullRequestId,
      category: input.category,
      severity: input.severity || "INFO",
      title: input.title,
      description: input.description,
      metadata: input.metadata,
    });
  } catch (err) {
    logger.error(
      { err: err instanceof Error ? err.message : String(err), title: input.title },
      "Failed to write activity log"
    );
  }
}

