import { NextRequest } from "next/server";
import { connectDatabase } from "@/lib/database/connection";
import { requirePermission } from "@/lib/auth/session";
import { buildTenantQuery } from "@/lib/auth/rbac";
import { paginationQuerySchema } from "@/lib/validation/schemas";
import { AIReviewModel, AIUsageModel } from "@/models";
import { apiSuccess, getCorrelationId, handleRouteError } from "@/lib/api/response";

export async function GET(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("reviews:view");
    await connectDatabase();

    const sp = req.nextUrl.searchParams;
    const qp = paginationQuerySchema.parse({
      page: sp.get("page") ?? 1,
      limit: sp.get("limit") ?? 20,
    });

    const tenantQuery = buildTenantQuery(user, sp.get("organizationId"));
    const query: Record<string, unknown> = { ...tenantQuery };
    const riskLevel = sp.get("riskLevel");
    if (riskLevel && riskLevel !== "ALL") query.riskLevel = riskLevel;

    const [reviews, total, usageAgg] = await Promise.all([
      AIReviewModel.find(query)
        .sort({ createdAt: -1 })
        .skip((qp.page - 1) * qp.limit)
        .limit(qp.limit)
        .populate("repositoryId", "name fullName")
        .populate("pullRequestId", "title prNumber authorUsername htmlUrl")
        .lean(),
      AIReviewModel.countDocuments(query),
      AIUsageModel.aggregate<{
        totalTokens: number;
        totalCostUsd: number;
        requests: number;
      }>([
        { $match: tenantQuery },
        {
          $group: {
            _id: null,
            totalTokens: { $sum: "$totalTokens" },
            totalCostUsd: { $sum: "$estimatedCostUsd" },
            requests: { $sum: 1 },
          },
        },
      ]),
    ]);

    return apiSuccess(
      {
        reviews,
        usageSummary: usageAgg[0] || { totalTokens: 0, totalCostUsd: 0, requests: 0 },
      },
      200,
      {
        page: qp.page,
        limit: qp.limit,
        total,
        totalPages: Math.ceil(total / qp.limit),
        correlationId,
      }
    );
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

