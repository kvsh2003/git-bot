import { NextRequest } from "next/server";
import mongoose from "mongoose";
import { z } from "zod";
import { connectDatabase } from "@/lib/database/connection";
import { getEnv, getIntegrationReadiness } from "@/config/env";
import { requirePermission } from "@/lib/auth/session";
import { buildTenantQuery } from "@/lib/auth/rbac";
import { paginationQuerySchema } from "@/lib/validation/schemas";
import { BackgroundJobModel, SystemSettingsModel } from "@/models";
import {
  cancelPendingJob,
  getQueueHealthSummary,
  manualRetryJob,
  recoverStaleJobs,
  republishOutboxJobs,
} from "@/lib/queue/job-queue";
import { runReconciliationCycle } from "@/modules/reconciliation/reconcile.service";
import { dispatchCentralWorker } from "@/services/job-dispatch.service";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { apiSuccess, AppError, getCorrelationId, handleRouteError } from "@/lib/api/response";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

const jobActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("retry"), jobId: z.string().min(1) }),
  z.object({ action: z.literal("cancel"), jobId: z.string().min(1) }),
  z.object({ action: z.literal("recover_stale") }),
  z.object({ action: z.literal("republish_outbox") }),
  z.object({ action: z.literal("run_reconcile") }),
  z.object({ action: z.literal("dispatch_worker") }),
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
      user.role === "SUPER_ADMIN"
        ? tenantQuery
        : { $or: [{ organizationId: { $exists: false } }, tenantQuery] };

    const status = sp.get("status");
    if (status && status !== "ALL") query.status = status;

    const type = sp.get("type");
    if (type && type !== "ALL") query.type = type;

    const [jobs, total, health, settings] = await Promise.all([
      BackgroundJobModel.find(query)
        .sort({ createdAt: -1 })
        .skip((qp.page - 1) * qp.limit)
        .limit(qp.limit)
        .lean(),
      BackgroundJobModel.countDocuments(query),
      getQueueHealthSummary(),
      SystemSettingsModel.findOne({ key: "global" }).lean(),
    ]);

    const env = getEnv();
    const telemetry = {
      jobProcessor: env.JOB_PROCESSOR,
      centralWorkerRepository: env.CENTRAL_WORKER_REPOSITORY || null,
      freeTierMode: settings?.freeTierLimits?.freeTierMode ?? env.FREE_TIER_MODE,
      vercelEnv: env.VERCEL_ENV || "local",
      queueConnected: true,
      cronSecretConfigured: Boolean(env.CRON_SECRET && env.CRON_SECRET.length >= 16),
      lastWebhookProcessedAt: settings?.lastWebhookProcessedAt ?? null,
      lastReconciliationAt: settings?.lastReconciliationAt ?? null,
      lastWorkerCompletedAt: settings?.githubActionsDispatch?.lastWorkerCompletedAt ?? null,
      lastDispatchStatus: settings?.githubActionsDispatch?.lastDispatchStatus ?? null,
      runsToday: settings?.githubActionsDispatch?.runsToday ?? 0,
      maxDailyRuns: settings?.freeTierLimits?.maxDailyWorkerRuns ?? env.MAX_DAILY_WORKER_RUNS,
      avgProcessingMs: health.AVG_DURATION_MS ?? 0,
      totalRetries: health.TOTAL_RETRIES ?? 0,
      unpublishedOutbox: health.UNPUBLISHED_OUTBOX ?? 0,
      integrations: getIntegrationReadiness(),
    };

    return apiSuccess({ jobs, health, telemetry }, 200, {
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

    if (parsed.action === "republish_outbox") {
      const republished = await republishOutboxJobs(50);
      await recordAuditLog({
        actor: user,
        action: "JOB_OUTBOX_REPUBLISHED",
        resourceType: "BackgroundJob",
        changes: { republished },
        outcome: "SUCCESS",
        correlationId,
      });
      return apiSuccess({ republished }, 200, { correlationId });
    }

    if (parsed.action === "dispatch_worker") {
      const dispatch = await dispatchCentralWorker({
        trigger: "manual",
        force: true,
        correlationId,
      });
      await recordAuditLog({
        actor: user,
        action: "GITHUB_ACTIONS_WORKER_DISPATCHED",
        resourceType: "BackgroundJob",
        changes: dispatch as unknown as Record<string, unknown>,
        outcome: dispatch.dispatched ? "SUCCESS" : "FAILURE",
        correlationId,
      });
      return apiSuccess({ dispatch }, dispatch.dispatched ? 202 : 200, {
        correlationId,
      });
    }

    if (parsed.action === "run_reconcile") {
      const summary = await runReconciliationCycle({ maxReposToScan: 10 });
      await recordAuditLog({
        actor: user,
        action: "MANUAL_RECONCILE_EXECUTED",
        resourceType: "SystemSettings",
        resourceId: "global",
        changes: summary as unknown as Record<string, unknown>,
        outcome: summary.errors.length === 0 ? "SUCCESS" : "FAILURE",
        correlationId,
      });
      return apiSuccess({ summary }, 200, { correlationId });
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

