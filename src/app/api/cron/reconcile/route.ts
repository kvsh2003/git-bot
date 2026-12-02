import crypto from "crypto";
import { NextRequest } from "next/server";
import { getEnv, isPreviewDeploymentBlocked } from "@/config/env";
import { runReconciliationCycle } from "@/modules/reconciliation/reconcile.service";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { apiSuccess, AppError, getCorrelationId, handleRouteError } from "@/lib/api/response";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export function verifyCronAuthorization(
  authorizationHeader: string | null,
  expectedSecret: string | undefined
): { ok: true } | { ok: false; status: number; code: string; message: string } {
  if (!expectedSecret || expectedSecret.trim().length < 16) {
    return {
      ok: false,
      status: 503,
      code: "CRON_SECRET_NOT_CONFIGURED",
      message: "CRON_SECRET is not configured on this deployment",
    };
  }

  if (!authorizationHeader || !authorizationHeader.startsWith("Bearer ")) {
    return {
      ok: false,
      status: 401,
      code: "UNAUTHORIZED",
      message: "Missing or malformed Authorization Bearer token",
    };
  }

  const provided = authorizationHeader.slice("Bearer ".length).trim();
  const providedBuf = Buffer.from(provided, "utf8");
  const expectedBuf = Buffer.from(expectedSecret.trim(), "utf8");

  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return {
      ok: false,
      status: 401,
      code: "UNAUTHORIZED",
      message: "Invalid CRON_SECRET credential",
    };
  }

  return { ok: true };
}

export async function GET(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const env = getEnv();
    const authResult = verifyCronAuthorization(
      req.headers.get("authorization"),
      env.CRON_SECRET
    );
    if (!authResult.ok) {
      throw new AppError(authResult.status, authResult.code, authResult.message);
    }

    if (isPreviewDeploymentBlocked()) {
      return apiSuccess(
        {
          skipped: true,
          reason:
            "Reconciliation skipped in Vercel Preview deployment (ALLOW_PREVIEW_AUTOMATION=false)",
        },
        200,
        { correlationId }
      );
    }

    const summary = await runReconciliationCycle();

    await recordAuditLog({
      actorType: "SYSTEM",
      action: "CRON_RECONCILE_EXECUTED",
      resourceType: "SystemSettings",
      resourceId: "global",
      changes: summary as unknown as Record<string, unknown>,
      outcome: summary.errors.length === 0 ? "SUCCESS" : "FAILURE",
      correlationId,
    }).catch(() => {});

    return apiSuccess(summary, 200, { correlationId });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

