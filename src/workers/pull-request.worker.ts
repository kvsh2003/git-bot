import type { IBackgroundJob } from "@/models/BackgroundJob";
import { dispatchWebhookEvent } from "@/modules/github/webhook.service";
import { analyzePullRequest } from "@/modules/pull-requests/pr-analysis.service";

export async function handleWebhookProcessingJob(
  job: IBackgroundJob
): Promise<Record<string, unknown>> {
  const deliveryId = String(job.payload.deliveryId || "");
  if (!deliveryId) {
    throw new Error("Missing deliveryId in WEBHOOK_PROCESSING job payload");
  }
  await dispatchWebhookEvent(deliveryId);
  return { deliveryId, dispatched: true };
}

export async function handlePullRequestAnalysisJob(
  job: IBackgroundJob
): Promise<Record<string, unknown>> {
  const githubRepoId = Number(job.payload.githubRepoId);
  const installationId = Number(job.payload.installationId || 0);
  const prNumber = Number(job.payload.prNumber);
  const action = job.payload.action ? String(job.payload.action) : undefined;

  if (!githubRepoId || !prNumber) {
    throw new Error("Missing githubRepoId or prNumber in PULL_REQUEST_ANALYSIS payload");
  }

  const pr = await analyzePullRequest({
    githubRepoId,
    installationId,
    prNumber,
    action,
  });

  return {
    pullRequestId: pr?._id?.toString() ?? null,
    headSha: pr?.headSha ?? null,
  };
}

