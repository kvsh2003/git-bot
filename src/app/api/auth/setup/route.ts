import { NextRequest } from "next/server";
import { apiError, apiSuccess, getCorrelationId, handleRouteError } from "@/lib/api/response";
import {
  ensureEnvBootstrappedSuperAdmin,
  isInitialSetupRequired,
} from "@/modules/auth/setup.service";

export async function GET(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    await ensureEnvBootstrappedSuperAdmin().catch(() => {});
    const required = await isInitialSetupRequired();
    return apiSuccess({ setupRequired: required, publicSetupEnabled: false }, 200, {
      correlationId,
    });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

export async function POST(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  return apiError(
    403,
    "PUBLIC_SETUP_DISABLED",
    "Public web administrator creation is disabled. Provision Super Admin via INIT_ADMIN_* environment variables or `npm run setup:admin`.",
    undefined,
    correlationId
  );
}
