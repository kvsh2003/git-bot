import { send, type SendOptions, type SendResult } from "@vercel/queue";
import { z } from "zod";
import { JOB_TYPES, type JobType } from "@/constants";

export const VERCEL_QUEUE_TOPICS = {
  WEBHOOKS: "kaishi-webhooks",
  PR_ANALYSIS: "kaishi-pr-analysis",
  AI_REVIEW: "kaishi-ai-review",
  MERGE: "kaishi-merge",
  EMAIL: "kaishi-email",
} as const;

export type VercelQueueTopic =
  (typeof VERCEL_QUEUE_TOPICS)[keyof typeof VERCEL_QUEUE_TOPICS];

export function getQueueTopicForJobType(type: JobType): VercelQueueTopic {
  switch (type) {
    case "WEBHOOK_PROCESSING":
    case "REPOSITORY_SYNC":
    case "PERIODIC_RECONCILIATION":
      return VERCEL_QUEUE_TOPICS.WEBHOOKS;
    case "PULL_REQUEST_ANALYSIS":
    case "CI_STATUS_CHECK":
    case "CONFLICT_DETECTION":
      return VERCEL_QUEUE_TOPICS.PR_ANALYSIS;
    case "AI_CODE_REVIEW":
      return VERCEL_QUEUE_TOPICS.AI_REVIEW;
    case "POLICY_EVALUATION":
    case "AUTO_MERGE":
      return VERCEL_QUEUE_TOPICS.MERGE;
    case "EMAIL_NOTIFICATION":
      return VERCEL_QUEUE_TOPICS.EMAIL;
  }
}

export const queueEnvelopeSchema = z.object({
  jobId: z.string().min(1),
  type: z.enum(JOB_TYPES),
  organizationId: z.string().optional(),
  correlationId: z.string().optional(),
});

export type QueueMessageEnvelope = z.infer<typeof queueEnvelopeSchema>;

export type QueueSenderFn = (
  topic: string,
  payload: QueueMessageEnvelope,
  options?: SendOptions
) => Promise<SendResult>;

let customSenderForTests: QueueSenderFn | null = null;

export function setCustomQueueSender(fn: QueueSenderFn | null): void {
  customSenderForTests = fn;
}

export async function publishToVercelQueue(input: {
  topic: VercelQueueTopic;
  envelope: QueueMessageEnvelope;
  idempotencyKey: string;
  delaySeconds?: number;
  retentionSeconds?: number;
}): Promise<{ messageId: string | null }> {
  const sender: QueueSenderFn =
    customSenderForTests ??
    ((topic, payload, options) => send(topic, payload, options));

  const options: SendOptions = {
    idempotencyKey: input.idempotencyKey.slice(0, 256),
    retentionSeconds: input.retentionSeconds ?? 86_400, // 24h durable retention
    ...(input.delaySeconds && input.delaySeconds > 0
      ? { delaySeconds: Math.min(86_400, Math.ceil(input.delaySeconds)) }
      : {}),
  };

  const result = await sender(input.topic, input.envelope, options);
  return { messageId: result?.messageId ?? null };
}

