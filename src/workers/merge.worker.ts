import type { IBackgroundJob } from "@/models/BackgroundJob";
import {
  evaluateAndPublishPullRequest,
  executeSafeMerge,
} from "@/modules/merge-engine/merge.service";

export async function handlePolicyEvaluationJob(
  job: IBackgroundJob
): Promise<Record<string, unknown>> {
  const pullRequestId = String(job.payload.pullRequestId || job.pullRequestId || "");
  if (!pullRequestId) {
    throw new Error("Missing pullRequestId in POLICY_EVALUATION job payload");
  }

  const evaluation = await evaluateAndPublishPullRequest(pullRequestId);
  return {
    eligible: evaluation?.eligible ?? false,
    finalStatus: evaluation?.finalStatus ?? null,
    reasonsCount: evaluation?.reasons?.length ?? 0,
  };
}

export async function handleAutoMergeJob(
  job: IBackgroundJob
): Promise<Record<string, unknown>> {
  const pullRequestId = String(job.payload.pullRequestId || job.pullRequestId || "");
  const expectedHeadSha = String(job.payload.expectedHeadSha || "");
  if (!pullRequestId || !expectedHeadSha) {
    throw new Error("Missing pullRequestId or expectedHeadSha in AUTO_MERGE job payload");
  }

  const result = await executeSafeMerge({
    pullRequestId,
    expectedHeadSha,
    triggeredBy: "AUTO_MERGE_ENGINE",
  });

  return { ...result };
}

