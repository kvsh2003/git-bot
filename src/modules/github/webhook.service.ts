import { connectDatabase } from "@/lib/database/connection";
import {
  OrganizationModel,
  PullRequestModel,
  RepositoryModel,
  SystemSettingsModel,
  WebhookEventModel,
} from "@/models";
import { enqueueJob } from "@/lib/queue/job-queue";
import {
  MAX_WEBHOOK_BODY_BYTES,
  SUPPORTED_GITHUB_EVENTS,
  sanitizeWebhookPayload,
  verifyGitHubWebhookSignature,
} from "@/lib/security/webhook";
import { CHECK_RUN_NAME } from "@/constants";
import { getEnv, isPreviewDeploymentBlocked } from "@/config/env";
import { resolveGitHubAppRuntimeConfig } from "@/lib/github/app";
import { AppError } from "@/lib/errors";
import { recordAuditLog } from "@/modules/audit/audit.service";
import { logger } from "@/lib/logger";

export interface WebhookIngestResult {
  deliveryId: string;
  eventType: string;
  duplicate: boolean;
  queued: boolean;
  ignored?: boolean;
  reason?: string;
}

export async function ingestGitHubWebhook(input: {
  rawBody: Buffer;
  deliveryId: string | null;
  eventType: string | null;
  signatureHeader: string | null;
  correlationId?: string;
}): Promise<WebhookIngestResult> {
  const env = getEnv();

  if (input.rawBody.byteLength > MAX_WEBHOOK_BODY_BYTES) {
    throw new AppError(413, "PAYLOAD_TOO_LARGE", "Webhook payload exceeds 5 MiB limit");
  }

  const runtimeGh =
    env.NODE_ENV === "test"
      ? { webhookSecret: env.GITHUB_WEBHOOK_SECRET }
      : await resolveGitHubAppRuntimeConfig().catch(() => ({
          webhookSecret: env.GITHUB_WEBHOOK_SECRET,
        }));
  const webhookSecret = runtimeGh.webhookSecret || env.GITHUB_WEBHOOK_SECRET;

  if (!webhookSecret) {
    throw new AppError(
      503,
      "WEBHOOK_SECRET_NOT_CONFIGURED",
      "GitHub webhook secret is not configured on this server"
    );
  }

  const signatureValid = verifyGitHubWebhookSignature(
    input.rawBody,
    input.signatureHeader,
    webhookSecret
  );

  if (!signatureValid) {
    await connectDatabase().catch(() => {});
    await recordAuditLog({
      actorType: "WEBHOOK",
      action: "WEBHOOK_SIGNATURE_INVALID",
      resourceType: "WebhookEvent",
      resourceId: input.deliveryId || "unknown",
      outcome: "DENIED",
      correlationId: input.correlationId,
    });
    throw new AppError(401, "INVALID_SIGNATURE", "Invalid webhook HMAC-SHA256 signature");
  }

  if (!input.deliveryId || !input.eventType) {
    throw new AppError(
      400,
      "MISSING_WEBHOOK_HEADERS",
      "X-GitHub-Delivery and X-GitHub-Event headers are required"
    );
  }

  if (!SUPPORTED_GITHUB_EVENTS.has(input.eventType)) {
    return {
      deliveryId: input.deliveryId,
      eventType: input.eventType,
      duplicate: false,
      queued: false,
      ignored: true,
      reason: `Event type '${input.eventType}' is not subscribed`,
    };
  }

  let parsedPayload: Record<string, unknown>;
  try {
    parsedPayload = JSON.parse(input.rawBody.toString("utf8")) as Record<string, unknown>;
  } catch {
    throw new AppError(400, "INVALID_JSON", "Malformed JSON webhook payload");
  }

  // Prevent self-triggering loops on our own check_run events
  if (input.eventType === "check_run") {
    const checkRun = parsedPayload.check_run as { name?: string } | undefined;
    if (checkRun?.name === CHECK_RUN_NAME && parsedPayload.action !== "rerequested") {
      return {
        deliveryId: input.deliveryId,
        eventType: input.eventType,
        duplicate: false,
        queued: false,
        ignored: true,
        reason: "Ignored self-generated bot check_run event to prevent event loops",
      };
    }
  }

  await connectDatabase();

  const sanitized = sanitizeWebhookPayload(parsedPayload);
  const installationId = (parsedPayload.installation as { id?: number } | undefined)?.id;
  const repoObj = parsedPayload.repository as { id?: number; full_name?: string } | undefined;
  const action = typeof parsedPayload.action === "string" ? parsedPayload.action : undefined;

  // Identify workspace/organization from verified installation or repository record
  let organizationId = undefined;
  if (repoObj?.id && typeof RepositoryModel?.findOne === "function") {
    const matchedRepo = await RepositoryModel.findOne(
      { githubRepoId: repoObj.id, authorized: true },
      { organizationId: 1 }
    ).lean();
    if (matchedRepo) {
      organizationId = matchedRepo.organizationId;
    }
  }
  if (!organizationId && installationId && typeof OrganizationModel?.findOne === "function") {
    const matchedOrg = await OrganizationModel.findOne(
      { installationId, status: "ACTIVE" },
      { _id: 1 }
    ).lean();
    if (matchedOrg) {
      organizationId = matchedOrg._id;
    }
  }

  const previewBlocked = isPreviewDeploymentBlocked();

  // Durable event storage with unique deliveryId index (idempotent duplicate prevention)
  try {
    await WebhookEventModel.create({
      deliveryId: input.deliveryId,
      eventType: input.eventType,
      action,
      installationId,
      organizationId,
      githubRepoId: repoObj?.id,
      repositoryFullName: repoObj?.full_name,
      signatureVerified: true,
      payload: sanitized,
      status:
        input.eventType === "ping"
          ? "PROCESSED"
          : previewBlocked
            ? "IGNORED"
            : "QUEUED",
      publishedToQueue: false,
      processedAt:
        input.eventType === "ping" || previewBlocked ? new Date() : undefined,
      lastError: previewBlocked
        ? "Ignored in Vercel Preview deployment (ALLOW_PREVIEW_AUTOMATION=false)"
        : undefined,
    });
  } catch (err: unknown) {
    const mongoErr = err as { code?: number };
    if (mongoErr?.code === 11000) {
      logger.info({ deliveryId: input.deliveryId }, "Duplicate GitHub webhook delivery ignored");
      return {
        deliveryId: input.deliveryId,
        eventType: input.eventType,
        duplicate: true,
        queued: false,
      };
    }
    throw err;
  }

  if (input.eventType === "ping") {
    return {
      deliveryId: input.deliveryId,
      eventType: input.eventType,
      duplicate: false,
      queued: false,
    };
  }

  if (previewBlocked) {
    return {
      deliveryId: input.deliveryId,
      eventType: input.eventType,
      duplicate: false,
      queued: false,
      ignored: true,
      reason: "Production automation is disabled in Vercel Preview deployments",
    };
  }

  // Transactional outbox: persist BackgroundJob + publish to Vercel Queue.
  // If queue publication temporarily fails, publishedToQueue stays false and /api/cron/reconcile recovers it.
  const enqueued = await enqueueJob({
    type: "WEBHOOK_PROCESSING",
    idempotencyKey: `webhook:${input.deliveryId}`,
    priority: input.eventType === "pull_request" ? 80 : 60,
    organizationId,
    payload: {
      deliveryId: input.deliveryId,
      eventType: input.eventType,
      action,
      installationId,
      githubRepoId: repoObj?.id,
    },
    correlationId: input.correlationId,
  });

  if (enqueued.publishedToQueue) {
    await WebhookEventModel.updateOne(
      { deliveryId: input.deliveryId },
      {
        $set: {
          publishedToQueue: true,
          publishedAt: new Date(),
          queueMessageId: enqueued.queueMessageId,
        },
      }
    );
  }

  await recordAuditLog({
    actorType: "WEBHOOK",
    organizationId,
    action: `WEBHOOK_RECEIVED:${input.eventType}`,
    resourceType: "WebhookEvent",
    resourceId: input.deliveryId,
    outcome: "SUCCESS",
    correlationId: input.correlationId,
  });

  return {
    deliveryId: input.deliveryId,
    eventType: input.eventType,
    duplicate: false,
    queued: true,
  };
}

export async function dispatchWebhookEvent(deliveryId: string): Promise<void> {
  await connectDatabase();
  const event = await WebhookEventModel.findOne({ deliveryId });
  if (!event) {
    throw new Error(`Webhook event ${deliveryId} not found`);
  }

  const payload = event.payload;
  const eventType = event.eventType;
  const action = event.action || "";

  if (eventType === "installation") {
    const { handleInstallationWebhookEvent } = await import("./sync.service");
    await handleInstallationWebhookEvent(action, payload);
  } else if (eventType === "installation_repositories" || eventType === "repository") {
    const { handleInstallationRepositoriesWebhook } = await import("./sync.service");
    await handleInstallationRepositoriesWebhook(payload);
  } else if (eventType === "pull_request") {
    const allowedPrActions = new Set([
      "opened",
      "reopened",
      "synchronize",
      "ready_for_review",
      "converted_to_draft",
      "edited",
      "closed",
    ]);
    if (allowedPrActions.has(action)) {
      const repoObj = payload.repository as { id?: number } | undefined;
      const prObj = payload.pull_request as {
        number?: number;
        head?: { sha?: string };
        base?: { sha?: string };
      } | undefined;
      if (repoObj?.id && prObj?.number) {
        const headSha = prObj.head?.sha || "unknown";
        const baseSha = prObj.base?.sha || "unknown";
        await enqueueJob({
          type: "PULL_REQUEST_ANALYSIS",
          idempotencyKey: `pr-analysis:${repoObj.id}:${prObj.number}:${headSha}:${baseSha}:${action}:${deliveryId}`,
          lockKey: `pr:${repoObj.id}:${prObj.number}`,
          priority: 85,
          payload: {
            githubRepoId: repoObj.id,
            installationId: event.installationId,
            prNumber: prObj.number,
            action,
            deliveryId,
          },
        });
      }
    }
  } else if (eventType === "push") {
    // Target branch changed -> recheck conflicts for all open PRs targeting this branch!
    const ref = typeof payload.ref === "string" ? payload.ref : "";
    const branchName = ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : "";
    const repoObj = payload.repository as { id?: number } | undefined;
    if (branchName && repoObj?.id) {
      const repo = await RepositoryModel.findOne({ githubRepoId: repoObj.id, authorized: true });
      if (repo) {
        const openPrs = await PullRequestModel.find({
          repositoryId: repo._id,
          state: "open",
          destinationBranch: branchName,
        });
        for (const pr of openPrs) {
          await enqueueJob({
            type: "CONFLICT_DETECTION",
            idempotencyKey: `conflict-base-push:${repo.githubRepoId}:${pr.prNumber}:${deliveryId}`,
            lockKey: `pr:${repo.githubRepoId}:${pr.prNumber}`,
            priority: 75,
            organizationId: repo.organizationId,
            repositoryId: repo._id,
            pullRequestId: pr._id,
            payload: {
              pullRequestId: pr._id.toString(),
              reason: `Target branch '${branchName}' updated`,
            },
          });
        }
      }
    }
  } else if (
    eventType === "pull_request_review" ||
    eventType === "check_run" ||
    eventType === "check_suite" ||
    eventType === "status" ||
    eventType === "workflow_run"
  ) {
    const repoObj = payload.repository as { id?: number } | undefined;
    const prObj = payload.pull_request as { number?: number } | undefined;
    const checkRunPrs =
      (payload.check_run as { pull_requests?: Array<{ number: number }> } | undefined)
        ?.pull_requests ||
      (payload.check_suite as { pull_requests?: Array<{ number: number }> } | undefined)
        ?.pull_requests ||
      (payload.workflow_run as { pull_requests?: Array<{ number: number }> } | undefined)
        ?.pull_requests ||
      [];

    const prNumbers = new Set<number>();
    if (prObj?.number) prNumbers.add(prObj.number);
    for (const p of checkRunPrs) {
      if (p.number) prNumbers.add(p.number);
    }

    if (repoObj?.id && prNumbers.size === 0 && typeof payload.sha === "string") {
      // status webhook carries commit sha instead of pull_requests list
      const matchingPrs = await PullRequestModel.find({
        githubRepoId: repoObj.id,
        headSha: payload.sha,
        state: "open",
      });
      for (const m of matchingPrs) prNumbers.add(m.prNumber);
    }

    if (repoObj?.id) {
      for (const prNumber of prNumbers) {
        const isRerequested =
          eventType === "check_run" && action === "rerequested";
        await enqueueJob({
          type: isRerequested ? "PULL_REQUEST_ANALYSIS" : "CI_STATUS_CHECK",
          idempotencyKey: `${eventType}:${repoObj.id}:${prNumber}:${deliveryId}`,
          lockKey: `pr:${repoObj.id}:${prNumber}`,
          priority: 70,
          payload: {
            githubRepoId: repoObj.id,
            installationId: event.installationId,
            prNumber,
            triggerEvent: eventType,
            deliveryId,
          },
        });
      }
    }
  }

  const now = new Date();
  await Promise.all([
    WebhookEventModel.updateOne(
      { _id: event._id },
      { $set: { status: "PROCESSED", processedAt: now } }
    ),
    SystemSettingsModel.findOneAndUpdate(
      { key: "global" },
      { $set: { lastWebhookProcessedAt: now } },
      { upsert: true }
    ),
  ]);
}

