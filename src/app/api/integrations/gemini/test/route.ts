import { NextRequest } from "next/server";
import { connectDatabase } from "@/lib/database/connection";
import { requirePermission } from "@/lib/auth/session";
import { testGeminiConnection } from "@/lib/gemini/client";
import { IntegrationConfigModel } from "@/models";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { apiSuccess, getCorrelationId, handleRouteError } from "@/lib/api/response";

export async function POST(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("integrations:test");
    await connectDatabase();

    const result = await testGeminiConnection();

    await IntegrationConfigModel.findOneAndUpdate(
      { provider: "GEMINI_AI" },
      {
        $set: {
          configured: result.ok,
          enabled: result.ok,
          healthStatus: result.ok ? "HEALTHY" : "UNHEALTHY",
          lastCheckedAt: new Date(),
          lastError: result.error,
          metadata: { model: result.model, latencyMs: result.latencyMs },
          updatedBy: user.id,
        },
      },
      { upsert: true }
    );

    await recordAuditLog({
      actor: user,
      action: "INTEGRATION_TEST_GEMINI",
      resourceType: "IntegrationConfig",
      resourceId: "GEMINI_AI",
      outcome: result.ok ? "SUCCESS" : "FAILURE",
      correlationId,
    });

    return apiSuccess(result, result.ok ? 200 : 422, { correlationId });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

