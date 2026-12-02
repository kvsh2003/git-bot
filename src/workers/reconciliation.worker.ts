import type { IBackgroundJob } from "@/models/BackgroundJob";
import {
  syncAllInstallations,
  syncInstallationRepositories,
} from "@/modules/github/sync.service";
import { runReconciliationCycle } from "@/modules/reconciliation/reconcile.service";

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
  const summary = await runReconciliationCycle();
  return summary as unknown as Record<string, unknown>;
}
