import { createVercelQueueConsumer } from "@/lib/queue/serverless-runner";

export const runtime = "nodejs";
export const maxDuration = 60;

export const POST = createVercelQueueConsumer({
  visibilityTimeoutSeconds: 300,
  maxDeliveries: 4,
});

