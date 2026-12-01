import { NextRequest } from "next/server";
import mongoose from "mongoose";
import { z } from "zod";
import { connectDatabase } from "@/lib/database/connection";
import { requirePermission } from "@/lib/auth/session";
import { assertOrganizationScope, buildTenantQuery } from "@/lib/auth/rbac";
import { paginationQuerySchema } from "@/lib/validation/schemas";
import { SecurityFindingModel } from "@/models";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { apiSuccess, AppError, getCorrelationId, handleRouteError } from "@/lib/api/response";

const patchFindingSchema = z.object({
  id: z.string().min(1),
  remediationStatus: z.enum(["OPEN", "ACKNOWLEDGED", "RESOLVED", "FALSE_POSITIVE"]),
});

export async function GET(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("security:view");
    await connectDatabase();

    const sp = req.nextUrl.searchParams;
    const qp = paginationQuerySchema.parse({
      page: sp.get("page") ?? 1,
      limit: sp.get("limit") ?? 25,
    });

    const tenantQuery = buildTenantQuery(user, sp.get("organizationId"));
    const query: Record<string, unknown> = { ...tenantQuery };

    const source = sp.get("source");
    if (source === "DETERMINISTIC") {
      query.source = { $ne: "AI_ADVISORY" };
    } else if (source === "AI_ADVISORY") {
      query.source = "AI_ADVISORY";
    }

    const severity = sp.get("severity");
    if (severity && severity !== "ALL") query.severity = severity;

    const status = sp.get("status");
    if (status && status !== "ALL") query.remediationStatus = status;

    const [findings, total, distribution] = await Promise.all([
      SecurityFindingModel.find(query)
        .sort({ createdAt: -1 })
        .skip((qp.page - 1) * qp.limit)
        .limit(qp.limit)
        .populate("repositoryId", "name fullName")
        .lean(),
      SecurityFindingModel.countDocuments(query),
      SecurityFindingModel.aggregate<{ _id: string; count: number }>([
        { $match: { ...tenantQuery, remediationStatus: "OPEN" } },
        { $group: { _id: "$severity", count: { $sum: 1 } } },
      ]),
    ]);

    return apiSuccess({ findings, severityDistribution: distribution }, 200, {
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

export async function PATCH(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("security:remediate");
    await connectDatabase();
    const parsed = patchFindingSchema.parse(await req.json());
    if (!mongoose.Types.ObjectId.isValid(parsed.id)) {
      throw new AppError(400, "INVALID_ID", "Invalid finding ID");
    }

    const existing = await SecurityFindingModel.findById(parsed.id);
    if (!existing) throw new AppError(404, "NOT_FOUND", "Security finding not found");
    assertOrganizationScope(user, existing.organizationId);

    const updated = await SecurityFindingModel.findByIdAndUpdate(
      parsed.id,
      {
        $set: {
          remediationStatus: parsed.remediationStatus,
          resolvedBy: parsed.remediationStatus === "RESOLVED" ? user.id : undefined,
          resolvedAt: parsed.remediationStatus === "RESOLVED" ? new Date() : undefined,
        },
      },
      { returnDocument: "after" }
    );

    await recordAuditLog({
      actor: user,
      organizationId: existing.organizationId,
      action: "SECURITY_FINDING_UPDATED",
      resourceType: "SecurityFinding",
      resourceId: parsed.id,
      changes: { remediationStatus: parsed.remediationStatus },
      outcome: "SUCCESS",
      correlationId,
    });

    return apiSuccess({ finding: updated }, 200, { correlationId });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

