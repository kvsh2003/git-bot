import { NextRequest } from "next/server";
import { ingestGitHubWebhook } from "@/modules/github/webhook.service";
import { apiSuccess, getCorrelationId, handleRouteError } from "@/lib/api/response";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { AppError } from "@/lib/api/response";

export const runtime = "nodejs";
export const maxDuration = 30;
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    const rl = checkRateLimit(`webhook:${ip}`, 300, 60_000);
    if (!rl.allowed) {
      throw new AppError(429, "RATE_LIMITED", "Webhook rate limit exceeded");
    }

    const rawBuffer = Buffer.from(await req.arrayBuffer());
    const deliveryId = req.headers.get("x-github-delivery");
    const eventType = req.headers.get("x-github-event");
    const signatureHeader = req.headers.get("x-hub-signature-256");

    const result = await ingestGitHubWebhook({
      rawBody: rawBuffer,
      deliveryId,
      eventType,
      signatureHeader,
      correlationId,
    });

    return apiSuccess(result, result.duplicate ? 200 : 202, { correlationId });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

