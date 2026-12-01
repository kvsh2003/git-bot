import { NextRequest } from "next/server";
import mongoose from "mongoose";
import { z } from "zod";
import { connectDatabase } from "@/lib/database/connection";
import { requirePermission } from "@/lib/auth/session";
import { assertOrganizationScope, buildTenantQuery } from "@/lib/auth/rbac";
import { developerUpsertSchema, paginationQuerySchema } from "@/lib/validation/schemas";
import { DeveloperModel } from "@/models";
import { sanitizeRegexInput } from "@/utils/format";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { apiSuccess, AppError, getCorrelationId, handleRouteError } from "@/lib/api/response";

const developerPatchSchema = developerUpsertSchema.partial().extend({
  id: z.string().min(1),
});

export async function GET(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("developers:view");
    await connectDatabase();

    const sp = req.nextUrl.searchParams;
    const qp = paginationQuerySchema.parse({
      page: sp.get("page") ?? 1,
      limit: sp.get("limit") ?? 25,
      search: sp.get("search") ?? undefined,
    });

    const query: Record<string, unknown> = {
      ...buildTenantQuery(user, sp.get("organizationId")),
    };

    if (qp.search) {
      const rx = new RegExp(sanitizeRegexInput(qp.search), "i");
      query.$or = [{ name: rx }, { githubUsername: rx }, { verifiedEmail: rx }];
    }

    const [developers, total] = await Promise.all([
      DeveloperModel.find(query)
        .sort({ updatedAt: -1 })
        .skip((qp.page - 1) * qp.limit)
        .limit(qp.limit)
        .populate("organizationId", "name slug")
        .populate("repositoryIds", "name fullName")
        .lean(),
      DeveloperModel.countDocuments(query),
    ]);

    return apiSuccess({ developers }, 200, {
      page: qp.page,
      limit: qp.limit,
      total,
      totalPages: Math.ceil(total / qp.limit),
      correlationId,
    });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

export async function POST(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("developers:manage");
    await connectDatabase();
    const parsed = developerUpsertSchema.parse(await req.json());
    assertOrganizationScope(user, parsed.organizationId);

    const hasVerifiedEmail = Boolean(parsed.verifiedEmail && parsed.emailVerified);

    const developer = await DeveloperModel.findOneAndUpdate(
      {
        organizationId: parsed.organizationId,
        githubUsername: parsed.githubUsername,
      },
      {
        $set: {
          name: parsed.name,
          githubUserId: parsed.githubUserId || undefined,
          verifiedEmail: parsed.verifiedEmail || undefined,
          emailVerified: hasVerifiedEmail,
          emailSource: hasVerifiedEmail ? "ADMIN_MAPPING" : "UNAVAILABLE",
          repositoryIds: parsed.repositoryIds,
          ...(parsed.notificationPreferences
            ? { notificationPreferences: parsed.notificationPreferences }
            : {}),
        },
      },
      { upsert: true, returnDocument: "after" }
    );

    await recordAuditLog({
      actor: user,
      organizationId: parsed.organizationId,
      action: "DEVELOPER_PROFILE_UPSERTED",
      resourceType: "Developer",
      resourceId: developer._id.toString(),
      changes: {
        githubUsername: parsed.githubUsername,
        emailVerified: hasVerifiedEmail,
      },
      outcome: "SUCCESS",
      correlationId,
    });

    return apiSuccess({ developer }, 200, { correlationId });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

export async function PATCH(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("developers:manage");
    await connectDatabase();
    const parsed = developerPatchSchema.parse(await req.json());

    if (!mongoose.Types.ObjectId.isValid(parsed.id)) {
      throw new AppError(400, "INVALID_ID", "Invalid developer ID");
    }

    const existing = await DeveloperModel.findById(parsed.id);
    if (!existing) throw new AppError(404, "NOT_FOUND", "Developer not found");
    assertOrganizationScope(user, existing.organizationId);

    if (parsed.organizationId) {
      assertOrganizationScope(user, parsed.organizationId);
    }

    const nextEmail =
      parsed.verifiedEmail !== undefined ? parsed.verifiedEmail || undefined : existing.verifiedEmail;
    const nextEmailVerified =
      parsed.emailVerified !== undefined
        ? Boolean(nextEmail && parsed.emailVerified)
        : Boolean(nextEmail && existing.emailVerified);

    const updated = await DeveloperModel.findByIdAndUpdate(
      parsed.id,
      {
        $set: {
          ...(parsed.name !== undefined ? { name: parsed.name } : {}),
          ...(parsed.githubUsername !== undefined ? { githubUsername: parsed.githubUsername } : {}),
          ...(parsed.githubUserId !== undefined ? { githubUserId: parsed.githubUserId || undefined } : {}),
          ...(parsed.organizationId !== undefined ? { organizationId: parsed.organizationId } : {}),
          ...(parsed.repositoryIds !== undefined ? { repositoryIds: parsed.repositoryIds } : {}),
          verifiedEmail: nextEmail,
          emailVerified: nextEmailVerified,
          emailSource: nextEmailVerified ? "ADMIN_MAPPING" : "UNAVAILABLE",
          ...(parsed.notificationPreferences
            ? { notificationPreferences: parsed.notificationPreferences }
            : {}),
        },
      },
      { returnDocument: "after" }
    );

    await recordAuditLog({
      actor: user,
      organizationId: existing.organizationId,
      action: "DEVELOPER_PROFILE_UPDATED",
      resourceType: "Developer",
      resourceId: parsed.id,
      changes: {
        name: parsed.name,
        githubUsername: parsed.githubUsername,
        emailVerified: nextEmailVerified,
      },
      outcome: "SUCCESS",
      correlationId,
    });

    return apiSuccess({ developer: updated }, 200, { correlationId });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

export async function DELETE(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("developers:manage");
    await connectDatabase();
    const id = req.nextUrl.searchParams.get("id");
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      throw new AppError(400, "INVALID_ID", "Valid developer id query parameter is required");
    }

    const existing = await DeveloperModel.findById(id);
    if (!existing) throw new AppError(404, "NOT_FOUND", "Developer not found");
    assertOrganizationScope(user, existing.organizationId);

    await DeveloperModel.deleteOne({ _id: existing._id });

    await recordAuditLog({
      actor: user,
      organizationId: existing.organizationId,
      action: "DEVELOPER_PROFILE_DELETED",
      resourceType: "Developer",
      resourceId: id,
      changes: { githubUsername: existing.githubUsername },
      outcome: "SUCCESS",
      correlationId,
    });

    return apiSuccess({ deleted: true, id }, 200, { correlationId });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}
