import { NextRequest } from "next/server";
import { connectDatabase } from "@/lib/database/connection";
import { requirePermission } from "@/lib/auth/session";
import { buildTenantQuery } from "@/lib/auth/rbac";
import { paginationQuerySchema } from "@/lib/validation/schemas";
import { EmailNotificationModel } from "@/models";
import { apiSuccess, getCorrelationId, handleRouteError } from "@/lib/api/response";

export async function GET(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("notifications:view");
    await connectDatabase();

    const sp = req.nextUrl.searchParams;
    const qp = paginationQuerySchema.parse({
      page: sp.get("page") ?? 1,
      limit: sp.get("limit") ?? 25,
    });

    const tenantQuery = buildTenantQuery(user, sp.get("organizationId"));
    const query: Record<string, unknown> = { ...tenantQuery };

    const status = sp.get("status");
    if (status && status !== "ALL") query.status = status;

    const [notifications, total, stats] = await Promise.all([
      EmailNotificationModel.find(query)
        .sort({ createdAt: -1 })
        .skip((qp.page - 1) * qp.limit)
        .limit(qp.limit)
        .populate("repositoryId", "name fullName")
        .populate("pullRequestId", "prNumber title")
        .lean(),
      EmailNotificationModel.countDocuments(query),
      EmailNotificationModel.aggregate<{ _id: string; count: number }>([
        { $match: tenantQuery },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ]),
    ]);

    return apiSuccess({ notifications, stats }, 200, {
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

