import type { IBackgroundJob } from "@/models/BackgroundJob";
import { runConflictDetectionForPR } from "@/modules/conflict-detection/conflict.engine";

export async function handleConflictDetectionJob(
  job: IBackgroundJob
): Promise<Record<string, unknown>> {
  const pullRequestId = String(job.payload.pullRequestId || job.pullRequestId || "");
  if (!pullRequestId) {
    throw new Error("Missing pullRequestId in CONFLICT_DETECTION job payload");
  }

  const attemptNumber = Number(job.payload.attemptNumber || 1);
  const report = await runConflictDetectionForPR({
    pullRequestId,
    attemptNumber,
  });

  return {
    conflictReportId: report?._id?.toString() ?? null,
    state: report?.state ?? null,
    conflictingFilesCount: report?.conflictingFiles?.length ?? 0,
  };
}

