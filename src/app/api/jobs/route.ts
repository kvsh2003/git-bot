import { NextRequest } from "next/server";
import mongoose from "mongoose";
import { z } from "zod";
import { connectDatabase } from "@/lib/database/connection";
import { requirePermission } from "@/lib/auth/session";
import { buildTenantQuery } from "@/lib/auth/rbac";
import { paginationQuerySchema } from "@/lib/validation/schemas";
import { BackgroundJobModel } from "@/models";
import {
  cancelPendingJob,
  getQueueHealthSummary,
  manualRetryJob,
  recoverStaleJobs,
} from "@/lib/queue/job-queue";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { apiSuccess, AppError, getCorrelationId, handleRouteError } from "@/lib/api/response";

const jobActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("retry"), jobId: z.string().min(1) }),
  z.object({ action: z.literal("cancel"), jobId: z.string().min(1) }),
  z.object({ action: z.literal("recover_stale") }),
]);

export async function GET(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("jobs:view");
    await connectDatabase();

    const sp = req.nextUrl.searchParams;
    const qp = paginationQuerySchema.parse({
      page: sp.get("page") ?? 1,
      limit: sp.get("limit") ?? 25,
    });

    const tenantQuery = buildTenantQuery(user, sp.get("organizationId"));
    const query: Record<string, unknown> =
      user.role === "SUPER_ADMIN" ? tenantQuery : { $or: [{ organizationId: { $exists: false } }, tenantQuery] };

    const status = sp.get("status");
    if (status && status !== "ALL") query.status = status;

    const type = sp.get("type");
    if (type && type !== "ALL") query.type = type;

    const [jobs, total, health] = await Promise.all([
      BackgroundJobModel.find(query)
        .sort({ createdAt: -1 })
        .skip((qp.page - 1) * qp.limit)
        .limit(qp.limit)
        .lean(),
      BackgroundJobModel.countDocuments(query),
      getQueueHealthSummary(),
    ]);

    return apiSuccess({ jobs, health }, 200, {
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
    const user = await requirePermission("jobs:manage");
    await connectDatabase();
    const parsed = jobActionSchema.parse(await req.json());

    if (parsed.action === "recover_stale") {
      const recovered = await recoverStaleJobs();
      return apiSuccess({ recovered }, 200, { correlationId });
    }

    if (!mongoose.Types.ObjectId.isValid(parsed.jobId)) {
      throw new AppError(400, "INVALID_ID", "Invalid job ID");
    }

    const updated =
      parsed.action === "retry"
        ? await manualRetryJob(parsed.jobId)
        : await cancelPendingJob(parsed.jobId);

    if (!updated) {
      throw new AppError(
        409,
        "JOB_NOT_ELIGIBLE",
        `Job is not eligible for '${parsed.action}' in its current state`
      );
    }

    await recordAuditLog({
      actor: user,
      action: `JOB_${parsed.action.toUpperCase()}`,
      resourceType: "BackgroundJob",
      resourceId: parsed.jobId,
      outcome: "SUCCESS",
      correlationId,
    });

    return apiSuccess({ job: updated }, 200, { correlationId });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

