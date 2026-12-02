import { NextRequest } from "next/server";
import mongoose from "mongoose";
import { connectDatabase } from "@/lib/database/connection";
import { requirePermission } from "@/lib/auth/session";
import { assertOrganizationScope } from "@/lib/auth/rbac";
import { PullRequestModel } from "@/models";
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
    const user = await requirePermission("pull_requests:recheck");
    const { id } = await context.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new AppError(400, "INVALID_ID", "Invalid pull request ID");
    }

    await connectDatabase();
    const pr = await PullRequestModel.findById(id);
    if (!pr) throw new AppError(404, "NOT_FOUND", "Pull Request not found");
    assertOrganizationScope(user, pr.organizationId);

    await PullRequestModel.updateOne(
      { _id: pr._id },
      { $set: { conflictState: "RECHECKING" } }
    );

    const { job } = await enqueueJob({
      type: "PULL_REQUEST_ANALYSIS",
      idempotencyKey: `manual-recheck:${pr.githubRepoId}:${pr.prNumber}:${Date.now()}`,
      lockKey: `pr:${pr.githubRepoId}:${pr.prNumber}`,
      priority: 90,
      organizationId: pr.organizationId,
      repositoryId: pr.repositoryId,
      pullRequestId: pr._id,
      payload: {
        githubRepoId: pr.githubRepoId,
        installationId: pr.installationId,
        prNumber: pr.prNumber,
        action: "manual_recheck",
      },
      correlationId,
    });

    await recordAuditLog({
      actor: user,
      organizationId: pr.organizationId,
      action: "PULL_REQUEST_RECHECK_REQUESTED",
      resourceType: "PullRequest",
      resourceId: id,
      outcome: "SUCCESS",
      correlationId,
    });

    return apiSuccess({ jobId: job._id.toString(), status: "RECHECKING" }, 202, {
      correlationId,
    });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

