import { NextRequest } from "next/server";
import { connectDatabase } from "@/lib/database/connection";
import { requirePermission } from "@/lib/auth/session";
import { verifyGitHubAppConnection } from "@/lib/github/app";
import { syncAllInstallations } from "@/modules/github/sync.service";
import { IntegrationConfigModel } from "@/models";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { apiSuccess, getCorrelationId, handleRouteError } from "@/lib/api/response";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("integrations:test");
    await connectDatabase();

    const result = await verifyGitHubAppConnection();

    // Use dotted metadata paths so dashboard-encrypted privateKey/webhookSecret are NEVER overwritten
    await IntegrationConfigModel.findOneAndUpdate(
      { provider: "GITHUB_APP" },
      {
        $set: {
          configured: result.ok,
          enabled: result.ok,
          healthStatus: result.ok ? "HEALTHY" : "UNHEALTHY",
          lastCheckedAt: new Date(),
          lastError: result.error,
          "metadata.appSlug": result.appSlug,
          "metadata.appName": result.appName,
          "metadata.installationsCount": result.installationsCount,
          updatedBy: user.id,
        },
      },
      { upsert: true }
    );

    // Automatically synchronize connected installations & repositories so they appear on the Dashboard immediately
    let syncSummary: {
      installationsSynced: number;
      repositoriesSynced: number;
      errors: string[];
    } | null = null;
    if (result.ok && (result.installationsCount ?? 0) > 0) {
      syncSummary = await syncAllInstallations().catch(() => null);
    }

    await recordAuditLog({
      actor: user,
      action: "INTEGRATION_TEST_GITHUB",
      resourceType: "IntegrationConfig",
      resourceId: "GITHUB_APP",
      outcome: result.ok ? "SUCCESS" : "FAILURE",
      correlationId,
    });

    return apiSuccess(
      { ...result, ...(syncSummary ? { sync: syncSummary } : {}) },
      result.ok ? 200 : 422,
      { correlationId }
    );
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

