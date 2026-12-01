import { NextRequest } from "next/server";
import { connectDatabase } from "@/lib/database/connection";
import { requirePermission } from "@/lib/auth/session";
import { buildTenantQuery } from "@/lib/auth/rbac";
import { paginationQuerySchema } from "@/lib/validation/schemas";
import { RepositoryModel } from "@/models";
import { sanitizeRegexInput } from "@/utils/format";
import { apiSuccess, getCorrelationId, handleRouteError } from "@/lib/api/response";

export async function GET(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("repositories:view");
    await connectDatabase();

    const sp = req.nextUrl.searchParams;
    const qp = paginationQuerySchema.parse({
      page: sp.get("page") ?? 1,
      limit: sp.get("limit") ?? 20,
      search: sp.get("search") ?? undefined,
      sortBy: sp.get("sortBy") ?? "lastActivityAt",
      sortOrder: sp.get("sortOrder") ?? "desc",
    });

    const tenantQuery = buildTenantQuery(user, sp.get("organizationId"));
    const query: Record<string, unknown> = { ...tenantQuery };

    const mode = sp.get("automationMode");
    if (mode && mode !== "ALL") query.automationMode = mode;

    const authorizedParam = sp.get("authorized");
    if (authorizedParam === "true") query.authorized = true;
    if (authorizedParam === "false") query.authorized = false;

    if (qp.search) {
      const rx = new RegExp(sanitizeRegexInput(qp.search), "i");
      query.$or = [{ name: rx }, { fullName: rx }, { language: rx }];
    }

    const allowedSort = new Set(["name", "lastActivityAt", "openPrCount", "activeConflictCount", "createdAt"]);
    const sortField = qp.sortBy && allowedSort.has(qp.sortBy) ? qp.sortBy : "lastActivityAt";
    const sortDir = qp.sortOrder === "asc" ? 1 : -1;

    const [items, total] = await Promise.all([
      RepositoryModel.find(query)
        .sort({ [sortField]: sortDir })
        .skip((qp.page - 1) * qp.limit)
        .limit(qp.limit)
        .populate("organizationId", "name slug githubLogin")
        .lean(),
      RepositoryModel.countDocuments(query),
    ]);

    return apiSuccess({ repositories: items }, 200, {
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

