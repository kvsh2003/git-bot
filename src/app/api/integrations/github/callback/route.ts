import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth/session";
import { syncSingleInstallationById } from "@/modules/github/sync.service";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { logger } from "@/lib/logger";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

/**
 * GitHub App Setup URL callback:
 *   https://<your-domain>/api/integrations/github/callback?installation_id=...&setup_action=install
 *
 * Verifies the installation directly against GitHub, syncs repositories immediately,
 * and links the connected GitHub account/organization to the authenticated user's workspace.
 */
export async function GET(req: NextRequest) {
  const appOrigin = req.nextUrl.origin;
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.redirect(new URL("/login", appOrigin));
  }

  const rawInstallationId = req.nextUrl.searchParams.get("installation_id");
  const installationId = rawInstallationId ? Number(rawInstallationId) : NaN;

  if (!Number.isInteger(installationId) || installationId <= 0) {
    return NextResponse.redirect(
      new URL("/organizations?error=invalid_installation", appOrigin)
    );
  }

  try {
    const synced = await syncSingleInstallationById(installationId, user.id);

    await recordAuditLog({
      actor: user,
      organizationId: synced.organizationId,
      action: "GITHUB_INSTALLATION_CALLBACK_LINKED",
      resourceType: "GitHubInstallation",
      resourceId: String(installationId),
      changes: {
        accountLogin: synced.accountLogin,
        repositoriesSynced: synced.repositoriesSynced,
      },
      outcome: "SUCCESS",
    }).catch(() => {});

    return NextResponse.redirect(
      new URL(
        `/organizations?connected=${encodeURIComponent(synced.accountLogin)}&repos=${synced.repositoriesSynced}`,
        appOrigin
      )
    );
  } catch (err) {
    logger.error(
      {
        installationId,
        userId: user.id,
        err: err instanceof Error ? err.message : String(err),
      },
      "GitHub App installation callback sync failed"
    );
    return NextResponse.redirect(
      new URL("/organizations?error=sync_failed", appOrigin)
    );
  }
}

