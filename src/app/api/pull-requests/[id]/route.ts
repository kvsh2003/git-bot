import { NextRequest } from "next/server";
import mongoose from "mongoose";
import { connectDatabase } from "@/lib/database/connection";
import { requirePermission } from "@/lib/auth/session";
import { assertOrganizationScope } from "@/lib/auth/rbac";
import {
  ActivityLogModel,
  AIReviewModel,
  ConflictReportModel,
  MergeRecordModel,
  PullRequestModel,
  SecurityFindingModel,
} from "@/models";
import { apiSuccess, AppError, getCorrelationId, handleRouteError } from "@/lib/api/response";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("pull_requests:view");
    const { id } = await context.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new AppError(400, "INVALID_ID", "Invalid pull request ID");
    }

    await connectDatabase();
    const pr = await PullRequestModel.findById(id)
      .populate("repositoryId", "name fullName automationMode defaultBranch htmlUrl")
      .populate("organizationId", "name slug")
      .lean();

    if (!pr) throw new AppError(404, "NOT_FOUND", "Pull Request not found");

    const orgId =
      typeof pr.organizationId === "object" && pr.organizationId && "_id" in pr.organizationId
        ? String((pr.organizationId as { _id: unknown })._id)
        : String(pr.organizationId);
    assertOrganizationScope(user, orgId);

    const [conflictReports, aiReviews, securityFindings, mergeRecords, timeline] =
      await Promise.all([
        ConflictReportModel.find({ pullRequestId: pr._id }).sort({ createdAt: -1 }).limit(10).lean(),
        AIReviewModel.find({ pullRequestId: pr._id }).sort({ createdAt: -1 }).limit(10).lean(),
        SecurityFindingModel.find({ pullRequestId: pr._id }).sort({ severity: 1, createdAt: -1 }).lean(),
        MergeRecordModel.find({ pullRequestId: pr._id }).sort({ attemptedAt: -1 }).limit(10).lean(),
        ActivityLogModel.find({ pullRequestId: pr._id }).sort({ createdAt: -1 }).limit(30).lean(),
      ]);

    return apiSuccess(
      {
        pullRequest: pr,
        conflictReports,
        aiReviews,
        securityFindings,
        mergeRecords,
        timeline,
      },
      200,
      { correlationId }
    );
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

