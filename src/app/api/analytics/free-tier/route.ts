import { NextRequest } from "next/server";
import { z } from "zod";
import { connectDatabase } from "@/lib/database/connection";
import { requirePermission } from "@/lib/auth/session";
import { SystemSettingsModel } from "@/models";
import { getFreeTierUsageSnapshot } from "@/modules/analytics/free-tier.service";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { apiSuccess, getCorrelationId, handleRouteError } from "@/lib/api/response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const updateFreeTierLimitsSchema = z.object({
  freeTierMode: z.boolean().optional(),
  maxDailyWorkerRuns: z.number().int().min(1).max(500).optional(),
  maxDailyGeminiRequests: z.number().int().min(1).max(5000).optional(),
  maxDailyEmails: z.number().int().min(1).max(500).optional(),
  githubActionsMonthlyMinutesBudget: z.number().int().min(60).max(50000).optional(),
  mongodbStorageSoftLimitMb: z.number().int().min(50).max(5120).optional(),
  aiDailyTokenLimit: z.number().int().min(1000).max(10_000_000).optional(),
});

export async function GET(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    await requirePermission("analytics:view");
    const snapshot = await getFreeTierUsageSnapshot();
    return apiSuccess(snapshot, 200, { correlationId });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

export async function PATCH(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("settings:manage");
    const parsed = updateFreeTierLimitsSchema.parse(await req.json());
    await connectDatabase();

    const updateSet: Record<string, unknown> = {
      updatedBy: user.id,
    };
    if (parsed.freeTierMode !== undefined) {
      updateSet["freeTierLimits.freeTierMode"] = parsed.freeTierMode;
    }
    if (parsed.maxDailyWorkerRuns !== undefined) {
      updateSet["freeTierLimits.maxDailyWorkerRuns"] = parsed.maxDailyWorkerRuns;
    }
    if (parsed.maxDailyGeminiRequests !== undefined) {
      updateSet["freeTierLimits.maxDailyGeminiRequests"] = parsed.maxDailyGeminiRequests;
    }
    if (parsed.maxDailyEmails !== undefined) {
      updateSet["freeTierLimits.maxDailyEmails"] = parsed.maxDailyEmails;
    }
    if (parsed.githubActionsMonthlyMinutesBudget !== undefined) {
      updateSet["freeTierLimits.githubActionsMonthlyMinutesBudget"] =
        parsed.githubActionsMonthlyMinutesBudget;
    }
    if (parsed.mongodbStorageSoftLimitMb !== undefined) {
      updateSet["freeTierLimits.mongodbStorageSoftLimitMb"] =
        parsed.mongodbStorageSoftLimitMb;
    }
    if (parsed.aiDailyTokenLimit !== undefined) {
      updateSet.aiDailyTokenLimit = parsed.aiDailyTokenLimit;
    }

    await SystemSettingsModel.findOneAndUpdate(
      { key: "global" },
      { $set: updateSet },
      { upsert: true }
    );

    await recordAuditLog({
      actor: user,
      action: "FREE_TIER_LIMITS_UPDATED",
      resourceType: "SystemSettings",
      resourceId: "global",
      changes: parsed as Record<string, unknown>,
      outcome: "SUCCESS",
      correlationId,
    });

    const snapshot = await getFreeTierUsageSnapshot();
    return apiSuccess(snapshot, 200, { correlationId });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

