import type { IBackgroundJob } from "@/models/BackgroundJob";
import { runAIReviewPipeline } from "@/modules/ai-review/ai-review.service";

export async function handleAIReviewJob(
  job: IBackgroundJob
): Promise<Record<string, unknown>> {
  const pullRequestId = String(job.payload.pullRequestId || job.pullRequestId || "");
  if (!pullRequestId) {
    throw new Error("Missing pullRequestId in AI_CODE_REVIEW job payload");
  }

  const force = Boolean(job.payload.force);
  const review = await runAIReviewPipeline({ pullRequestId, force });

  return {
    aiReviewId: review?._id?.toString() ?? null,
    status: review?.status ?? "DISABLED",
    riskLevel: review?.riskLevel ?? null,
    findingsCount: review?.findings?.length ?? 0,
  };
}

