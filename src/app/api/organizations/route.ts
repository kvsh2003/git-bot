import { NextRequest } from "next/server";
import mongoose from "mongoose";
import { z } from "zod";
import { connectDatabase } from "@/lib/database/connection";
import { requirePermission } from "@/lib/auth/session";
import {
  ActivityLogModel,
  AIReviewModel,
  ConflictReportModel,
  DeveloperModel,
  EmailNotificationModel,
  GitHubInstallationModel,
  MergeRecordModel,
  OrganizationModel,
  PullRequestModel,
  RepositoryModel,
  SecurityFindingModel,
} from "@/models";
import { getGitHubAppAsync } from "@/lib/github/app";
import { syncAllInstallations } from "@/modules/github/sync.service";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { apiSuccess, getCorrelationId, handleRouteError, AppError } from "@/lib/api/response";
import { assertOrganizationScope } from "@/lib/auth/rbac";

const orgActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("sync_all") }),
  z.object({
    action: z.literal("approve_ai_policy"),
    organizationId: z.string().min(1),
    approved: z.boolean(),
  }),
]);

export async function GET(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("organizations:view");
    await connectDatabase();

    const filter =
      user.role === "SUPER_ADMIN" ? {} : { _id: { $in: user.organizationIds } };

    const [orgs, installations, repoCounts] = await Promise.all([
      OrganizationModel.find(filter).sort({ createdAt: -1 }).lean(),
      GitHubInstallationModel.find(
        user.role === "SUPER_ADMIN" ? {} : { organizationId: { $in: user.organizationIds } }
      ).lean(),
      RepositoryModel.aggregate<{ _id: string; total: number; authorized: number }>([
        {
          $group: {
            _id: { $toString: "$organizationId" },
            total: { $sum: 1 },
            authorized: { $sum: { $cond: ["$authorized", 1, 0] } },
          },
        },
      ]),
    ]);

    const repoMap = new Map(repoCounts.map((r) => [r._id, r]));
    const instByOrg = new Map<string, typeof installations>();
    for (const inst of installations) {
      const key = inst.organizationId.toString();
      const list = instByOrg.get(key) || [];
      list.push(inst);
      instByOrg.set(key, list);
    }

    const enriched = orgs.map((o) => ({
      ...o,
      installations: instByOrg.get(o._id.toString()) || [],
      repositoryStats: repoMap.get(o._id.toString()) || { total: 0, authorized: 0 },
    }));

    return apiSuccess({ organizations: enriched }, 200, { correlationId });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

export async function POST(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    await connectDatabase();
    const parsed = orgActionSchema.parse(await req.json());

    if (parsed.action === "sync_all") {
      const user = await requirePermission("repositories:sync");
      const result = await syncAllInstallations();
      await recordAuditLog({
        actor: user,
        action: "ORGANIZATIONS_SYNC_ALL",
        resourceType: "Organization",
        changes: result,
        outcome: result.errors.length === 0 ? "SUCCESS" : "FAILURE",
        correlationId,
      });
      return apiSuccess(result, 200, { correlationId });
    }

    const user = await requirePermission("organizations:manage");
    assertOrganizationScope(user, parsed.organizationId);
    const updated = await OrganizationModel.findByIdAndUpdate(
      parsed.organizationId,
      {
        $set: {
          aiDataProcessingApproved: parsed.approved,
          aiDataProcessingApprovedBy: user.id,
          aiDataProcessingApprovedAt: parsed.approved ? new Date() : undefined,
        },
      },
      { returnDocument: "after" }
    );
    if (!updated) throw new AppError(404, "NOT_FOUND", "Organization not found");

    await recordAuditLog({
      actor: user,
      organizationId: updated._id,
      action: "ORGANIZATION_AI_POLICY_UPDATED",
      resourceType: "Organization",
      resourceId: updated._id.toString(),
      changes: { aiDataProcessingApproved: parsed.approved },
      outcome: "SUCCESS",
      correlationId,
    });

    return apiSuccess({ organization: updated }, 200, { correlationId });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

export async function DELETE(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("organizations:manage");
    await connectDatabase();

    const id = req.nextUrl.searchParams.get("id");
    const uninstallOnGitHub = req.nextUrl.searchParams.get("uninstallOnGitHub") !== "false";

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      throw new AppError(400, "INVALID_ID", "Valid organization id query parameter is required");
    }

    const org = await OrganizationModel.findById(id);
    if (!org) throw new AppError(404, "NOT_FOUND", "Organization not found");
    assertOrganizationScope(user, org._id);

    const installations = await GitHubInstallationModel.find({ organizationId: org._id }).lean();
    const installationIds = Array.from(
      new Set([...(org.installationIds || []), ...installations.map((i) => i.installationId)])
    );

    const githubUninstallResults: Array<{ installationId: number; ok: boolean; error?: string }> = [];
    if (uninstallOnGitHub && installationIds.length > 0) {
      try {
        const app = await getGitHubAppAsync();
        for (const instId of installationIds) {
          try {
            await app.octokit.request("DELETE /app/installations/{installation_id}", {
              installation_id: instId,
            });
            githubUninstallResults.push({ installationId: instId, ok: true });
          } catch (instErr) {
            const status = (instErr as { status?: number })?.status;
            // 404 means already uninstalled on GitHub — treat as clean
            githubUninstallResults.push({
              installationId: instId,
              ok: status === 404,
              error:
                status === 404
                  ? undefined
                  : instErr instanceof Error
                    ? instErr.message
                    : "Failed uninstalling on GitHub",
            });
          }
        }
      } catch (appErr) {
        githubUninstallResults.push({
          installationId: 0,
          ok: false,
          error: appErr instanceof Error ? appErr.message : "GitHub App unavailable",
        });
      }
    }

    // Remove all local records scoped to this disconnected GitHub account/organization
    await Promise.all([
      GitHubInstallationModel.deleteMany({ organizationId: org._id }),
      RepositoryModel.deleteMany({ organizationId: org._id }),
      PullRequestModel.deleteMany({ organizationId: org._id }),
      ConflictReportModel.deleteMany({ organizationId: org._id }),
      AIReviewModel.deleteMany({ organizationId: org._id }),
      SecurityFindingModel.deleteMany({ organizationId: org._id }),
      MergeRecordModel.deleteMany({ organizationId: org._id }),
      DeveloperModel.deleteMany({ organizationId: org._id }),
      EmailNotificationModel.deleteMany({ organizationId: org._id }),
      ActivityLogModel.deleteMany({ organizationId: org._id }),
      OrganizationModel.deleteOne({ _id: org._id }),
    ]);

    await recordAuditLog({
      actor: user,
      action: "ORGANIZATION_DISCONNECTED",
      resourceType: "Organization",
      resourceId: id,
      changes: {
        githubLogin: org.githubLogin,
        installationIds,
        uninstallOnGitHub,
        githubUninstallResults,
      },
      outcome: "SUCCESS",
      correlationId,
    });

    return apiSuccess(
      {
        disconnected: true,
        githubLogin: org.githubLogin,
        githubUninstallResults,
      },
      200,
      { correlationId }
    );
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

