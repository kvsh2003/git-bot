import { NextRequest } from "next/server";
import { connectDatabase } from "@/lib/database/connection";
import { requirePermission } from "@/lib/auth/session";
import { buildTenantQuery } from "@/lib/auth/rbac";
import { paginationQuerySchema } from "@/lib/validation/schemas";
import { AuditLogModel } from "@/models";
import { sanitizeRegexInput } from "@/utils/format";
import { apiSuccess, getCorrelationId, handleRouteError } from "@/lib/api/response";

export async function GET(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("audit_logs:view");
    await connectDatabase();

    const sp = req.nextUrl.searchParams;
    const qp = paginationQuerySchema.parse({
      page: sp.get("page") ?? 1,
      limit: sp.get("limit") ?? 30,
      search: sp.get("search") ?? undefined,
    });

    const query: Record<string, unknown> = {
      ...buildTenantQuery(user, sp.get("organizationId")),
    };

    const outcome = sp.get("outcome");
    if (outcome && outcome !== "ALL") query.outcome = outcome;

    if (qp.search) {
      const rx = new RegExp(sanitizeRegexInput(qp.search), "i");
      query.$or = [{ action: rx }, { actorEmail: rx }, { resourceType: rx }];
    }

    const [logs, total] = await Promise.all([
      AuditLogModel.find(query)
        .sort({ createdAt: -1 })
        .skip((qp.page - 1) * qp.limit)
        .limit(qp.limit)
        .lean(),
      AuditLogModel.countDocuments(query),
    ]);

    return apiSuccess({ auditLogs: logs }, 200, {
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

