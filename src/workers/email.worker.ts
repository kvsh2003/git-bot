import type { IBackgroundJob } from "@/models/BackgroundJob";
import type { EmailTemplateType } from "@/models/EmailNotification";
import { sendDeveloperPRNotification } from "@/modules/email/email.service";

export async function handleEmailNotificationJob(
  job: IBackgroundJob
): Promise<Record<string, unknown>> {
  const pullRequestId = String(job.payload.pullRequestId || job.pullRequestId || "");
  const templateType = String(job.payload.templateType || "") as EmailTemplateType;
  const headSha = String(job.payload.headSha || "");

  if (!pullRequestId || !templateType || !headSha) {
    throw new Error("Invalid EMAIL_NOTIFICATION job payload");
  }

  const result = await sendDeveloperPRNotification({
    pullRequestId,
    templateType,
    headSha,
    conflictingFiles: Array.isArray(job.payload.conflictingFiles)
      ? (job.payload.conflictingFiles as string[])
      : undefined,
    details: job.payload.errorMessage ? String(job.payload.errorMessage) : undefined,
    manualOverride: Boolean(job.payload.manualOverride),
  });

  if (result.status === "FAILED") {
    throw new Error(result.error || "Email delivery failed");
  }

  return { ...result };
}

