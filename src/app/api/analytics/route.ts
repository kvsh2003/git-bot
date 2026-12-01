import { NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth/session";
import {
  getAnalyticsSeries,
  getDashboardOverview,
} from "@/modules/analytics/analytics.service";
import { apiSuccess, getCorrelationId, handleRouteError } from "@/lib/api/response";

export async function GET(req: NextRequest) {
  const correlationId = getCorrelationId(req.headers);
  try {
    const user = await requirePermission("analytics:view");
    const sp = req.nextUrl.searchParams;
    const organizationId = sp.get("organizationId");
    const days = Number(sp.get("days") || 30);

    const [overview, series] = await Promise.all([
      getDashboardOverview(user, organizationId),
      getAnalyticsSeries(user, { organizationId, days }),
    ]);

    return apiSuccess({ overview, series }, 200, { correlationId });
  } catch (err) {
    return handleRouteError(err, correlationId);
  }
}

