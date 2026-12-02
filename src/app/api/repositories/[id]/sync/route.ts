import { NextRequest } from "next/server";
import mongoose from "mongoose";
import { connectDatabase } from "@/lib/database/connection";
import { requirePermission } from "@/lib/auth/session";
import { assertOrganizationScope } from "@/lib/auth/rbac";
import { RepositoryModel } from "@/models";
import { enqueueJob } from "@/lib/queue/job-queue";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { apiSuccess, AppError, getCorrelationId, handleRouteError } from "@/lib/api/response";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("repositories:sync");
    const { id } = await context.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new AppError(400, "INVALID_ID", "Invalid repository ID");
    }

    await connectDatabase();
    const repo = await RepositoryModel.findById(id);
    if (!repo) throw new AppError(404, "NOT_FOUND", "Repository not found");
    assertOrganizationScope(user, repo.organizationId);

    const { job } = await enqueueJob({
      type: "REPOSITORY_SYNC",
      idempotencyKey: `repo-sync:${repo.installationId}:${Math.floor(Date.now() / 15000)}`,
      priority: 70,
      organizationId: repo.organizationId,
      repositoryId: repo._id,
      payload: {
        installationId: repo.installationId,
        organizationId: repo.organizationId.toString(),
      },
      correlationId,
    });

    await recordAuditLog({
      actor: user,
      organizationId: repo.organizationId,
      action: "REPOSITORY_SYNC_TRIGGERED",
      resourceType: "Repository",
      resourceId: id,
      outcome: "SUCCESS",
      correlationId,
    });

    return apiSuccess({ jobId: job._id.toString(), status: job.status }, 202, {
      correlationId,
    });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

