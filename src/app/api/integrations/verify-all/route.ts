import { NextRequest } from "next/server";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/session";
import { runFullIntegrationVerification } from "@/modules/integrations/verification.service";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { apiSuccess, getCorrelationId, handleRouteError } from "@/lib/api/response";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

const verifyBodySchema = z
  .object({
    testEmailRecipient: z.string().email().optional().or(z.literal("")),
  })
  .optional();

export async function POST(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("integrations:test");
    const rawBody = await req.json().catch(() => ({}));
    const parsed = verifyBodySchema.parse(rawBody);

    const report = await runFullIntegrationVerification({
      testEmailRecipient: parsed?.testEmailRecipient || undefined,
      includeGitCheck: true,
    });

    await recordAuditLog({
      actor: user,
      action: "INTEGRATIONS_FULL_VERIFICATION",
      resourceType: "IntegrationConfig",
      changes: {
        statuses: Object.fromEntries(report.services.map((s) => [s.key, s.status])),
      },
      outcome: report.services.some((s) => s.status === "FAILED") ? "FAILURE" : "SUCCESS",
      correlationId,
    });

    return apiSuccess(report, 200, { correlationId });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

