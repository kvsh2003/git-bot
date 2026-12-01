import type { IBackgroundJob } from "@/models/BackgroundJob";
import {
  syncAllInstallations,
  syncInstallationRepositories,
} from "@/modules/github/sync.service";
import { isGitHubAppConfigured } from "@/lib/github/app";

export async function handleRepositorySyncJob(
  job: IBackgroundJob
): Promise<Record<string, unknown>> {
  const installationId = job.payload.installationId
    ? Number(job.payload.installationId)
    : undefined;
  const organizationId = job.payload.organizationId
    ? String(job.payload.organizationId)
    : undefined;

  if (installationId) {
    const count = await syncInstallationRepositories(installationId, organizationId);
    return { installationId, repositoriesSynced: count };
  }

  return await syncAllInstallations();
}

export async function handlePeriodicReconciliationJob(): Promise<Record<string, unknown>> {
  if (!isGitHubAppConfigured()) {
    return { skipped: true, reason: "GitHub App not configured" };
  }
  const summary = await syncAllInstallations();
  return { ...summary };
}
