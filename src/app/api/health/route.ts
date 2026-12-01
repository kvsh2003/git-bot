import { NextRequest } from "next/server";
import { checkDatabaseHealth } from "@/lib/database/connection";
import { getIntegrationReadiness } from "@/config/env";
import { getQueueHealthSummary } from "@/lib/queue/job-queue";
import { SystemSettingsModel } from "@/models";
import { apiSuccess, getCorrelationId } from "@/lib/api/response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  const dbHealth = await checkDatabaseHealth();
  const readiness = getIntegrationReadiness();

  let queueHealth: Record<string, number> | null = null;
  let workerAlive = false;
  let workerHeartbeatAt: string | null = null;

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
      worker: { alive: workerAlive, lastHeartbeatAt: workerHeartbeatAt },
      queue: queueHealth,
      integrations: readiness,
    },
    healthy ? 200 : 503,
    { correlationId }
  );
}

