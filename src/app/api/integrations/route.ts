import { NextRequest } from "next/server";
import { connectDatabase, checkDatabaseHealth } from "@/lib/database/connection";
import { requirePermission } from "@/lib/auth/session";
import { getEnv, getIntegrationReadiness } from "@/config/env";
import { resolveGitHubAppRuntimeConfig } from "@/lib/github/app";
import { GITHUB_REQUIRED_PERMISSIONS } from "@/constants";
import { IntegrationConfigModel } from "@/models";
import { maskSecret } from "@/utils/format";
import { apiSuccess, getCorrelationId, handleRouteError } from "@/lib/api/response";

export async function GET(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    await requirePermission("settings:view");
    await connectDatabase();

    const env = getEnv();
    const readiness = getIntegrationReadiness();
    const [dbHealth, configs, ghRuntime] = await Promise.all([
      checkDatabaseHealth(),
      IntegrationConfigModel.find({}).lean(),
      resolveGitHubAppRuntimeConfig(),
    ]);

    const configMap = new Map(configs.map((c) => [c.provider, c]));
    const appUrl = env.APP_URL.replace(/\/$/, "");
    const effectiveGhConfigured = Boolean(ghRuntime.appId && ghRuntime.privateKey);

    return apiSuccess(
      {
        githubApp: {
          configured: effectiveGhConfigured,
          configSource: ghRuntime.source,
          webhookSecretConfigured: Boolean(ghRuntime.webhookSecret),
          privateKeyConfigured: Boolean(ghRuntime.privateKey),
          appId: ghRuntime.appId || null,
          appSlug: ghRuntime.appSlug || null,
          installationUrl: ghRuntime.appSlug
            ? `https://github.com/apps/${ghRuntime.appSlug}/installations/new`
            : null,
          webhookEndpoint: `${appUrl}/api/webhooks/github`,
          requiredPermissions: GITHUB_REQUIRED_PERMISSIONS,
          lastCheckedAt: configMap.get("GITHUB_APP")?.lastCheckedAt ?? null,
          healthStatus:
            configMap.get("GITHUB_APP")?.healthStatus ??
            (effectiveGhConfigured ? "HEALTHY" : "UNCONFIGURED"),
          lastError: configMap.get("GITHUB_APP")?.lastError ?? null,
        },
        gemini: {
          configured: readiness.gemini,
          apiKeyMasked: maskSecret(env.GEMINI_API_KEY),
          primaryModel: env.GEMINI_MODEL || "gemini-2.5-flash",
          fallbackModel: env.GEMINI_FALLBACK_MODEL || "gemini-2.5-pro",
          maxInputTokens: env.GEMINI_MAX_INPUT_TOKENS,
          dailyTokenLimit: env.GEMINI_DAILY_TOKEN_LIMIT,
          enabled: env.AI_REVIEW_ENABLED,
          lastCheckedAt: configMap.get("GEMINI_AI")?.lastCheckedAt ?? null,
          healthStatus:
            configMap.get("GEMINI_AI")?.healthStatus ??
            (readiness.gemini ? "HEALTHY" : "UNCONFIGURED"),
          lastError: configMap.get("GEMINI_AI")?.lastError ?? null,
        },
        smtp: {
          configured: readiness.smtp,
          host: env.SMTP_HOST || null,
          port: env.SMTP_PORT,
          secure: env.SMTP_SECURE,
          userMasked: maskSecret(env.SMTP_USER),
          from: env.EMAIL_FROM,
          enabled: env.EMAIL_NOTIFICATIONS_ENABLED,
          lastCheckedAt: configMap.get("SMTP")?.lastCheckedAt ?? null,
          healthStatus:
            configMap.get("SMTP")?.healthStatus ??
            (readiness.smtp ? "HEALTHY" : "UNCONFIGURED"),
          lastError: configMap.get("SMTP")?.lastError ?? null,
        },
        mongodb: {
          configured: readiness.mongodb,
          connected: dbHealth.connected,
          latencyMs: dbHealth.latencyMs ?? null,
          healthStatus: dbHealth.connected ? "HEALTHY" : "UNHEALTHY",
          error: dbHealth.error ?? null,
        },
      },
      200,
      { correlationId }
    );
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

