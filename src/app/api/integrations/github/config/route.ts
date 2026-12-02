import { NextRequest } from "next/server";
import { z } from "zod";
import { connectDatabase } from "@/lib/database/connection";
import { requirePermission } from "@/lib/auth/session";
import { IntegrationConfigModel } from "@/models";
import { encryptSecret } from "@/lib/security/encryption";
import { resetGitHubAppCache, verifyGitHubAppConnection } from "@/lib/github/app";
import { syncAllInstallations } from "@/modules/github/sync.service";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { apiSuccess, AppError, getCorrelationId, handleRouteError } from "@/lib/api/response";

const githubConfigSchema = z.object({
  appId: z.string().trim().min(1, "GitHub App ID is required").max(32),
  appSlug: z.string().trim().min(1, "GitHub App Slug is required").max(120),
  privateKey: z.string().optional().default(""),
  webhookSecret: z.string().optional().default(""),
});

export async function POST(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("integrations:manage");
    await connectDatabase();

    const parsed = githubConfigSchema.parse(await req.json());
    const existing = await IntegrationConfigModel.findOne({ provider: "GITHUB_APP" }).lean();
    const existingMeta = (existing?.metadata || {}) as Record<string, unknown>;

    const nextMeta: Record<string, unknown> = {
      ...existingMeta,
      appId: parsed.appId,
      appSlug: parsed.appSlug,
      configuredViaDashboard: true,
    };

    const trimmedPem = parsed.privateKey.trim();
    if (trimmedPem.length > 0) {
      if (!trimmedPem.includes("BEGIN") || !trimmedPem.includes("PRIVATE KEY")) {
        throw new AppError(
          400,
          "INVALID_PEM",
          "Private key must be a valid PEM block (BEGIN RSA PRIVATE KEY / BEGIN PRIVATE KEY)"
        );
      }
      nextMeta.privateKeyEncrypted = encryptSecret(trimmedPem);
    }

    const trimmedWebhook = parsed.webhookSecret.trim();
    if (trimmedWebhook.length > 0) {
      if (trimmedWebhook.length < 16) {
        throw new AppError(
          400,
          "WEAK_WEBHOOK_SECRET",
          "Webhook secret should be at least 16 characters"
        );
      }
      nextMeta.webhookSecretEncrypted = encryptSecret(trimmedWebhook);
    }

    await IntegrationConfigModel.findOneAndUpdate(
      { provider: "GITHUB_APP" },
      {
        $set: {
          configured: true,
          enabled: true,
          metadata: nextMeta,
          secretRefs: [
            ...(nextMeta.privateKeyEncrypted ? ["encrypted:privateKey"] : ["env:GITHUB_APP_PRIVATE_KEY"]),
            ...(nextMeta.webhookSecretEncrypted ? ["encrypted:webhookSecret"] : ["env:GITHUB_WEBHOOK_SECRET"]),
          ],
          updatedBy: user.id,
        },
      },
      { upsert: true, returnDocument: "after" }
    );

    resetGitHubAppCache();

    // Immediately verify the saved configuration against GitHub and sync installations
    const verify = await verifyGitHubAppConnection();
    await IntegrationConfigModel.updateOne(
      { provider: "GITHUB_APP" },
      {
        $set: {
          healthStatus: verify.ok ? "HEALTHY" : "UNHEALTHY",
          lastCheckedAt: new Date(),
          lastError: verify.error,
        },
      }
    );

    let syncSummary: {
      installationsSynced: number;
      repositoriesSynced: number;
      errors: string[];
    } | null = null;
    if (verify.ok && (verify.installationsCount ?? 0) > 0) {
      syncSummary = await syncAllInstallations().catch(() => null);
    }

    await recordAuditLog({
      actor: user,
      action: "GITHUB_APP_CONFIG_SAVED",
      resourceType: "IntegrationConfig",
      resourceId: "GITHUB_APP",
      changes: {
        appId: parsed.appId,
        appSlug: parsed.appSlug,
        privateKeyUpdated: trimmedPem.length > 0,
        webhookSecretUpdated: trimmedWebhook.length > 0,
        verified: verify.ok,
      },
      outcome: verify.ok ? "SUCCESS" : "FAILURE",
      correlationId,
    });

    return apiSuccess(
      {
        saved: true,
        verified: verify.ok,
        appName: verify.appName,
        installationsCount: verify.installationsCount,
        ...(syncSummary ? { sync: syncSummary } : {}),
        error: verify.error,
      },
      200,
      { correlationId }
    );
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

export async function DELETE(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("integrations:manage");
    await connectDatabase();

    await IntegrationConfigModel.findOneAndUpdate(
      { provider: "GITHUB_APP" },
      {
        $set: {
          metadata: { configuredViaDashboard: false },
          updatedBy: user.id,
        },
      }
    );

    resetGitHubAppCache();

    await recordAuditLog({
      actor: user,
      action: "GITHUB_APP_DASHBOARD_CONFIG_CLEARED",
      resourceType: "IntegrationConfig",
      resourceId: "GITHUB_APP",
      outcome: "SUCCESS",
      correlationId,
    });

    return apiSuccess({ cleared: true }, 200, { correlationId });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}
