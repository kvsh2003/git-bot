import { NextRequest } from "next/server";
import { connectDatabase } from "@/lib/database/connection";
import { requirePermission } from "@/lib/auth/session";
import { buildTenantQuery } from "@/lib/auth/rbac";
import { paginationQuerySchema } from "@/lib/validation/schemas";
import { ConflictReportModel } from "@/models";
import { apiSuccess, getCorrelationId, handleRouteError } from "@/lib/api/response";

export async function GET(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("conflicts:view");
    await connectDatabase();

    const sp = req.nextUrl.searchParams;
    const qp = paginationQuerySchema.parse({
      page: sp.get("page") ?? 1,
      limit: sp.get("limit") ?? 20,
    });

    const query: Record<string, unknown> = {
      ...buildTenantQuery(user, sp.get("organizationId")),
      isStale: false,
    };

    const state = sp.get("state");
    if (state && state !== "ALL") {
      query.state = state;
    }

    const [reports, total] = await Promise.all([
      ConflictReportModel.find(query)
        .sort({ analyzedAt: -1 })
        .skip((qp.page - 1) * qp.limit)
        .limit(qp.limit)
        .populate("repositoryId", "name fullName")
        .populate("pullRequestId", "title authorUsername htmlUrl prNumber state")
        .lean(),
      ConflictReportModel.countDocuments(query),
    ]);

    return apiSuccess({ conflicts: reports }, 200, {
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

