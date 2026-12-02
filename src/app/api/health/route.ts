import { NextRequest } from "next/server";
import { checkDatabaseHealth } from "@/lib/database/connection";
import { getEnv, getIntegrationReadiness, isPreviewDeploymentBlocked } from "@/config/env";
import { getQueueHealthSummary } from "@/lib/queue/job-queue";
import { SystemSettingsModel } from "@/models";
import { apiSuccess, getCorrelationId } from "@/lib/api/response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  const env = getEnv();
  const dbHealth = await checkDatabaseHealth();
  const readiness = getIntegrationReadiness();

  let queueHealth: Record<string, number> | null = null;
  let workerAlive = false;
  let workerHeartbeatAt: string | null = null;
  let lastWebhookProcessedAt: string | null = null;
  let lastReconciliationAt: string | null = null;

  if (dbHealth.connected) {
    try {
      const [q, settings] = await Promise.all([
        getQueueHealthSummary(),
        SystemSettingsModel.findOne({ key: "global" }).lean(),
      ]);
      queueHealth = q;
      if (settings?.workerHeartbeatAt) {
        workerHeartbeatAt = new Date(settings.workerHeartbeatAt).toISOString();
        workerAlive = Date.now() - new Date(settings.workerHeartbeatAt).getTime() < 90_000;
      }
      if (settings?.lastWebhookProcessedAt) {
        lastWebhookProcessedAt = new Date(settings.lastWebhookProcessedAt).toISOString();
      }
      if (settings?.lastReconciliationAt) {
        lastReconciliationAt = new Date(settings.lastReconciliationAt).toISOString();
      }
    } catch {
      // Keep health endpoint resilient
    }
  }

  const healthy = dbHealth.connected;
  return apiSuccess(
    {
      status: healthy ? "ok" : "degraded",
      timestamp: new Date().toISOString(),
      database: dbHealth,
      serverless: {
        jobProcessor: env.JOB_PROCESSOR,
        freeTierMode: env.FREE_TIER_MODE,
        centralWorkerRepository: env.CENTRAL_WORKER_REPOSITORY || null,
        vercelEnv: env.VERCEL_ENV || "local",
        previewAutomationBlocked: isPreviewDeploymentBlocked(),
        cronSecretConfigured: Boolean(env.CRON_SECRET && env.CRON_SECRET.length >= 16),
        lastWebhookProcessedAt,
        lastReconciliationAt,
      },
      worker: {
        mode: env.JOB_PROCESSOR,
        alive:
          env.JOB_PROCESSOR === "github-actions" || env.JOB_PROCESSOR === "vercel"
            ? dbHealth.connected
            : workerAlive,
        lastHeartbeatAt: workerHeartbeatAt,
      },
      queue: queueHealth,
      integrations: readiness,
    },
    healthy ? 200 : 503,
    { correlationId }
  );
}

