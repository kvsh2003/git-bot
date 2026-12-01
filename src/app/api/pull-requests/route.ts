import { NextRequest } from "next/server";
import mongoose from "mongoose";
import { connectDatabase } from "@/lib/database/connection";
import { requirePermission } from "@/lib/auth/session";
import { buildTenantQuery } from "@/lib/auth/rbac";
import { paginationQuerySchema } from "@/lib/validation/schemas";
import { PullRequestModel } from "@/models";
import { sanitizeRegexInput } from "@/utils/format";
import { apiSuccess, getCorrelationId, handleRouteError } from "@/lib/api/response";

export async function GET(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("pull_requests:view");
    await connectDatabase();

    const sp = req.nextUrl.searchParams;
    const qp = paginationQuerySchema.parse({
      page: sp.get("page") ?? 1,
      limit: sp.get("limit") ?? 20,
      search: sp.get("search") ?? undefined,
      sortBy: sp.get("sortBy") ?? "updatedAt",
      sortOrder: sp.get("sortOrder") ?? "desc",
    });

    const tenantQuery = buildTenantQuery(user, sp.get("organizationId"));
    const query: Record<string, unknown> = { ...tenantQuery };

    const state = sp.get("state");
    if (state && state !== "ALL") query.state = state;

    const conflictState = sp.get("conflictState");
    if (conflictState && conflictState !== "ALL") query.conflictState = conflictState;

    const repositoryId = sp.get("repositoryId");
    if (repositoryId && mongoose.Types.ObjectId.isValid(repositoryId)) {
      query.repositoryId = new mongoose.Types.ObjectId(repositoryId);
    }

    if (user.role === "DEVELOPER" && sp.get("mine") === "true" && user.githubUsername) {
      query.authorUsername = user.githubUsername;
    }

    if (qp.search) {
      const rx = new RegExp(sanitizeRegexInput(qp.search), "i");
      query.$or = [
        { title: rx },
        { authorUsername: rx },
        { sourceBranch: rx },
        { destinationBranch: rx },
      ];
    }

    const allowedSort = new Set(["updatedAt", "createdAt", "prNumber", "reviewStatus", "ciStatus"]);
    const sortField = qp.sortBy && allowedSort.has(qp.sortBy) ? qp.sortBy : "updatedAt";
    const sortDir = qp.sortOrder === "asc" ? 1 : -1;

    const [items, total] = await Promise.all([
      PullRequestModel.find(query)
        .sort({ [sortField]: sortDir })
        .skip((qp.page - 1) * qp.limit)
        .limit(qp.limit)
        .populate("repositoryId", "name fullName automationMode defaultBranch")
        .lean(),
      PullRequestModel.countDocuments(query),
    ]);

    return apiSuccess({ pullRequests: items }, 200, {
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

