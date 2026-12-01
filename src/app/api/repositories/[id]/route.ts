import { NextRequest } from "next/server";
import mongoose from "mongoose";
import { connectDatabase } from "@/lib/database/connection";
import { requirePermission } from "@/lib/auth/session";
import { assertOrganizationScope, assertPermission } from "@/lib/auth/rbac";
import { repositoryUpdateSchema } from "@/lib/validation/schemas";
import {
  ActivityLogModel,
  AutomationRuleModel,
  PullRequestModel,
  RepositoryModel,
} from "@/models";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { apiSuccess, AppError, getCorrelationId, handleRouteError } from "@/lib/api/response";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("repositories:view");
    const { id } = await context.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new AppError(400, "INVALID_ID", "Invalid repository ID");
    }

    await connectDatabase();
    const repo = await RepositoryModel.findById(id)
      .populate("organizationId", "name slug githubLogin aiDataProcessingApproved")
      .lean();
    if (!repo) throw new AppError(404, "NOT_FOUND", "Repository not found");

    const orgId =
      typeof repo.organizationId === "object" && repo.organizationId && "_id" in repo.organizationId
        ? String((repo.organizationId as { _id: unknown })._id)
        : String(repo.organizationId);
    assertOrganizationScope(user, orgId);

    const [pullRequests, rules, activities] = await Promise.all([
      PullRequestModel.find({ repositoryId: repo._id }).sort({ updatedAt: -1 }).limit(25).lean(),
      AutomationRuleModel.find({
        $or: [
          { scope: "REPOSITORY", repositoryId: repo._id },
          { scope: "ORGANIZATION", organizationId: orgId },
          { scope: "GLOBAL" },
        ],
      }).lean(),
      ActivityLogModel.find({ repositoryId: repo._id }).sort({ createdAt: -1 }).limit(20).lean(),
    ]);

    return apiSuccess({ repository: repo, pullRequests, rules, activities }, 200, {
      correlationId,
    });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("repositories:manage");
    const { id } = await context.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new AppError(400, "INVALID_ID", "Invalid repository ID");
    }

    await connectDatabase();
    const existing = await RepositoryModel.findById(id);
    if (!existing) throw new AppError(404, "NOT_FOUND", "Repository not found");
    assertOrganizationScope(user, existing.organizationId);

    const parsed = repositoryUpdateSchema.parse(await req.json());

    if (parsed.automationMode === "AUTOMATIC_MERGE") {
      assertPermission(user, "automation:approve_auto_merge");
    }

    const updated = await RepositoryModel.findByIdAndUpdate(
      id,
      { $set: parsed },
      { returnDocument: "after" }
    );

    await recordAuditLog({
      actor: user,
      organizationId: existing.organizationId,
      action: "REPOSITORY_CONFIG_UPDATED",
      resourceType: "Repository",
      resourceId: id,
      changes: parsed as Record<string, unknown>,
      outcome: "SUCCESS",
      correlationId,
    });

    return apiSuccess({ repository: updated }, 200, { correlationId });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

