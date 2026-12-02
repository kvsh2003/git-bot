import { NextRequest } from "next/server";
import mongoose from "mongoose";
import { connectDatabase } from "@/lib/database/connection";
import { requirePermission } from "@/lib/auth/session";
import { assertOrganizationScope } from "@/lib/auth/rbac";
import { manualMergeSchema } from "@/lib/validation/schemas";
import { PullRequestModel } from "@/models";
import { executeSafeMerge } from "@/modules/merge-engine/merge.service";
import { apiSuccess, AppError, getCorrelationId, handleRouteError } from "@/lib/api/response";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("pull_requests:merge");
    const { id } = await context.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new AppError(400, "INVALID_ID", "Invalid pull request ID");
    }

    await connectDatabase();
    const pr = await PullRequestModel.findById(id);
    if (!pr) throw new AppError(404, "NOT_FOUND", "Pull Request not found");
    assertOrganizationScope(user, pr.organizationId);

    const rawBody = await req.json().catch(() => ({}));
    const parsed = manualMergeSchema.parse(rawBody);

    const result = await executeSafeMerge({
      pullRequestId: pr._id.toString(),
      expectedHeadSha: parsed.expectedHeadSha || pr.headSha,
      triggeredBy: "MANUAL_DASHBOARD",
      actorId: user.id,
      methodOverride: parsed.method,
    });

    const status = result.merged || result.status === "QUEUED_NATIVE" ? 200 : 409;
    return apiSuccess(result, status, { correlationId });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

