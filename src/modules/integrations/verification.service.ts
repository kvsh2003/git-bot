import { execFile } from "child_process";
import fs from "fs";
import path from "path";
import { promisify } from "util";
import { getEnv, validateEnvSafe } from "@/config/env";
import { checkDatabaseHealth, connectDatabase } from "@/lib/database/connection";
import {
  isGitHubAppConfiguredAsync,
  resolveGitHubAppRuntimeConfig,
  resolveGitHubPrivateKeyPath,
  verifyGitHubAppConnection,
} from "@/lib/github/app";
import { isGeminiConfigured, testGeminiConnection } from "@/lib/gemini/client";
import {
  createSmtpTransporter,
  isSmtpConfigured,
  testSmtpConnection,
} from "@/modules/email/email.service";
import { inspectEncryptionMasterKey } from "@/lib/security/encryption";
import {
  computeGitHubSignature,
  verifyGitHubWebhookSignature,
} from "@/lib/security/webhook";
import {
  acquireNextJob,
  completeJob,
  enqueueJob,
  getQueueHealthSummary,
  renewJobLease,
} from "@/lib/queue/job-queue";
import { BackgroundJobModel, SystemSettingsModel } from "@/models";

const execFileAsync = promisify(execFile);

export type VerificationStatus =
  | "CONNECTED"
  | "FAILED"
  | "NOT CONFIGURED"
  | "NOT TESTED";

export interface ServiceVerificationItem {
  key: string;
  name: string;
  status: VerificationStatus;
  summary: string;
  details?: Record<string, unknown>;
  troubleshooting?: string;
}

export interface FullVerificationReport {
  timestamp: string;
  autoMergeEnabled: boolean;
  killSwitchActive: boolean;
  services: ServiceVerificationItem[];
}

function sanitizeErrorMessage(raw?: string): string {
  if (!raw) return "Unknown error";
  return raw
    .replace(/mongodb(?:\+srv)?:\/\/[^@\s]+@/gi, "mongodb://[REDACTED]@")
    .replace(/\b(?:ghp|gho|ghs|AIza|sk_)[A-Za-z0-9_\-]{12,}\b/g, "[REDACTED]")
    .replace(/-----BEGIN [^-]+-----[\s\S]*?-----END [^-]+-----/g, "[REDACTED_KEY]")
    .slice(0, 300);
}

export async function runFullIntegrationVerification(options?: {
  testEmailRecipient?: string;
  includeGitCheck?: boolean;
}): Promise<FullVerificationReport> {
  const services: ServiceVerificationItem[] = [];

  // 1. Zod Environment Validation
  const envValidation = validateEnvSafe();
  if (!envValidation.valid || !envValidation.config) {
    services.push({
      key: "env_validation",
      name: "Environment Validation (Zod)",
      status: "FAILED",
      summary: `${envValidation.issues.length} validation issue(s) found`,
      details: { issues: envValidation.issues },
      troubleshooting:
        "Fix invalid or missing environment variables in .env and ensure no secret variable starts with NEXT_PUBLIC_.",
    });
  } else {
    services.push({
      key: "env_validation",
      name: "Environment Validation (Zod)",
      status: "CONNECTED",
      summary: `All environment schemas valid (NODE_ENV=${envValidation.config.NODE_ENV}, TZ=${envValidation.config.DEFAULT_TIMEZONE})`,
      details: {
        nodeEnv: envValidation.config.NODE_ENV,
        appUrl: envValidation.config.APP_URL,
        autoMergeEnabled: envValidation.config.AUTO_MERGE_ENABLED,
        aiReviewEnabled: envValidation.config.AI_REVIEW_ENABLED,
        emailNotificationsEnabled: envValidation.config.EMAIL_NOTIFICATIONS_ENABLED,
        automationKillSwitch: envValidation.config.AUTOMATION_KILL_SWITCH,
      },
    });
  }

  const env = envValidation.config ?? getEnv();

  // 2. Encryption Master Key
  const encCheck = inspectEncryptionMasterKey();
  services.push({
    key: "encryption_key",
    name: "Encryption Master Key (AES-256-GCM)",
    status: !encCheck.configured
      ? "NOT CONFIGURED"
      : encCheck.valid
        ? "CONNECTED"
        : "FAILED",
    summary: encCheck.valid
      ? `Valid ${encCheck.encoding} key (${encCheck.decodedByteLength} bytes), AES-256-GCM round-trip passed`
      : encCheck.error || "Invalid ENCRYPTION_MASTER_KEY",
    details: {
      encoding: encCheck.encoding,
      charLength: encCheck.charLength,
      decodedByteLength: encCheck.decodedByteLength,
      roundTripPassed: encCheck.roundTripPassed,
      ...(encCheck.warning ? { warning: encCheck.warning } : {}),
    },
    troubleshooting: !encCheck.valid
      ? "Generate a 256-bit hex key with `openssl rand -hex 32` and set ENCRYPTION_MASTER_KEY in .env."
      : undefined,
  });

  // 3. MongoDB Connection
  const dbHealth = await checkDatabaseHealth();
  services.push({
    key: "mongodb",
    name: "MongoDB Database",
    status: dbHealth.connected ? "CONNECTED" : "FAILED",
    summary: dbHealth.connected
      ? `Connected and ping succeeded (${dbHealth.latencyMs}ms)`
      : `Connection failed: ${sanitizeErrorMessage(dbHealth.error)}`,
    details: { latencyMs: dbHealth.latencyMs ?? null },
    troubleshooting: !dbHealth.connected
      ? "Verify MONGODB_URI credentials, Atlas IP allowlist, or start local MongoDB via `docker compose up -d mongodb`."
      : undefined,
  });

  // 4. GitHub OAuth (Staff Auth)
  const hasAuthSecret = Boolean(env.AUTH_SECRET && env.AUTH_SECRET.length >= 32);
  const hasOAuth = Boolean(env.AUTH_GITHUB_ID && env.AUTH_GITHUB_SECRET);
  if (!hasOAuth) {
    services.push({
      key: "github_oauth",
      name: "GitHub OAuth (Staff Sign-In)",
      status: "NOT CONFIGURED",
      summary: "AUTH_GITHUB_ID or AUTH_GITHUB_SECRET is not set",
      troubleshooting:
        "Create a GitHub OAuth App with callback `${APP_URL}/api/auth/callback/github` and set AUTH_GITHUB_ID / AUTH_GITHUB_SECRET.",
    });
  } else {
    let oauthReachable = false;
    let oauthStatusCode: number | null = null;
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(
        `https://github.com/login/oauth/authorize?client_id=${encodeURIComponent(env.AUTH_GITHUB_ID)}`,
        { method: "HEAD", redirect: "manual", signal: controller.signal }
      );
      clearTimeout(t);
      oauthStatusCode = res.status;
      // GitHub returns 302 (redirect to login) for valid client_id, 404 for nonexistent client_id
      oauthReachable = res.status >= 200 && res.status < 400;
    } catch {
      oauthReachable = false;
    }

    const oauthOk = hasAuthSecret && oauthReachable;
    services.push({
      key: "github_oauth",
      name: "GitHub OAuth (Staff Sign-In)",
      status: oauthOk ? "CONNECTED" : "FAILED",
      summary: oauthOk
        ? `OAuth Client ID accepted by GitHub (HTTP ${oauthStatusCode}), AUTH_SECRET length=${env.AUTH_SECRET.length}`
        : !hasAuthSecret
          ? "AUTH_SECRET is missing or shorter than 32 characters"
          : `GitHub OAuth endpoint check failed (HTTP ${oauthStatusCode ?? "network error"})`,
      details: {
        authSecretValid: hasAuthSecret,
        authUrl: env.AUTH_URL,
        callbackUrl: `${env.AUTH_URL.replace(/\/$/, "")}/api/auth/callback/github`,
        githubOAuthHttpStatus: oauthStatusCode,
      },
      troubleshooting: !oauthOk
        ? "Verify AUTH_GITHUB_ID/AUTH_GITHUB_SECRET match your GitHub OAuth App and AUTH_SECRET has >= 32 chars."
        : undefined,
    });
  }

  // 5 & 6. GitHub App Authentication, Permissions & Installations/Repositories
  const ghRuntimeCfg = await resolveGitHubAppRuntimeConfig().catch(() => null);
  if (!(await isGitHubAppConfiguredAsync())) {
    const resolvedPem = resolveGitHubPrivateKeyPath();
    services.push({
      key: "github_app",
      name: "GitHub App & Installations",
      status: "NOT CONFIGURED",
      summary: resolvedPem
        ? `GITHUB_APP_ID or private key missing (checked ${resolvedPem})`
        : "GITHUB_APP_ID and private key are not configured",
      troubleshooting:
        "Configure GITHUB_APP_ID and GITHUB_APP_PRIVATE_KEY_PATH=secrets/github-app.pem (or GITHUB_APP_PRIVATE_KEY).",
    });
  } else {
    const ghRes = await verifyGitHubAppConnection({ includeRepositories: true });
    if (!ghRes.ok) {
      services.push({
        key: "github_app",
        name: "GitHub App & Installations",
        status: "FAILED",
        summary: sanitizeErrorMessage(ghRes.error),
        troubleshooting:
          "Confirm GITHUB_APP_ID matches your GitHub App and secrets/github-app.pem is a valid RSA private key for that App.",
      });
    } else {
      const missingPerms = ghRes.missingAppPermissions || [];
      services.push({
        key: "github_app",
        name: "GitHub App & Installations",
        status: "CONNECTED",
        summary: `Authenticated as '${ghRes.appName}' (slug: ${ghRes.appSlug}, ${ghRes.installationsCount} installation(s), ${ghRes.totalRepositories ?? 0} authorized repo(s))`,
        details: {
          appId: ghRes.appId,
          appSlug: ghRes.appSlug,
          appName: ghRes.appName,
          permissions: ghRes.permissions,
          missingBaselinePermissions: missingPerms,
          autoMergeCapable: ghRes.autoMergeCapable,
          installationsCount: ghRes.installationsCount,
          totalRepositories: ghRes.totalRepositories ?? 0,
          installations: (ghRes.installations || []).map((inst) => ({
            installationId: inst.installationId,
            accountLogin: inst.accountLogin,
            accountType: inst.accountType,
            repositorySelection: inst.repositorySelection,
            suspended: inst.suspended,
            missingBaselinePermissions: inst.missingBaselinePermissions,
            repositoriesCount: inst.repositoriesCount,
            repositories: inst.repositories.map((r) => `${r.fullName} (${r.visibility}, ${r.defaultBranch})`),
          })),
        },
        troubleshooting:
          missingPerms.length > 0
            ? `Missing baseline permissions on GitHub App: ${missingPerms.join("; ")}. Update permissions in GitHub App Settings and accept the update on installations.`
            : undefined,
      });
    }
  }

  // 7. GitHub Webhook Signature Validation
  const effectiveWebhookSecret =
    ghRuntimeCfg?.webhookSecret || env.GITHUB_WEBHOOK_SECRET;
  if (!effectiveWebhookSecret) {
    services.push({
      key: "github_webhook",
      name: "GitHub Webhook HMAC-SHA256",
      status: "NOT CONFIGURED",
      summary: "GITHUB_WEBHOOK_SECRET is not set",
      troubleshooting:
        "Generate a secret with `openssl rand -hex 32` and configure it in both GitHub App Webhook settings and .env.",
    });
  } else {
    const sampleBody = Buffer.from('{"zen":"kaishi-webhook-self-test"}', "utf8");
    const validSig = computeGitHubSignature(sampleBody, effectiveWebhookSecret);
    const acceptValid = verifyGitHubWebhookSignature(sampleBody, validSig, effectiveWebhookSecret);
    const rejectBad = !verifyGitHubWebhookSignature(
      sampleBody,
      "sha256=" + "0".repeat(64),
      effectiveWebhookSecret
    );
    const rejectTampered = !verifyGitHubWebhookSignature(
      Buffer.from('{"zen":"tampered"}', "utf8"),
      validSig,
      effectiveWebhookSecret
    );
    const ok = acceptValid && rejectBad && rejectTampered;
    services.push({
      key: "github_webhook",
      name: "GitHub Webhook HMAC-SHA256",
      status: ok ? "CONNECTED" : "FAILED",
      summary: ok
        ? `Constant-time HMAC-SHA256 verification self-test passed (secret length=${effectiveWebhookSecret.length})`
        : "Webhook HMAC verification self-test failed",
      details: {
        endpoint: `${env.APP_URL.replace(/\/$/, "")}/api/webhooks/github`,
        secretLength: effectiveWebhookSecret.length,
        strongSecret: effectiveWebhookSecret.length >= 32,
      },
    });
  }

  // 8 & 9. Gemini AI Auth, Model Availability & Non-Confidential Minimal Test
  if (!isGeminiConfigured()) {
    services.push({
      key: "gemini_ai",
      name: "Google Gemini AI (@google/genai)",
      status: "NOT CONFIGURED",
      summary: "GEMINI_API_KEY is not set",
      troubleshooting: "Configure GEMINI_API_KEY and GEMINI_MODEL in .env.",
    });
  } else {
    const gemRes = await testGeminiConnection();
    services.push({
      key: "gemini_ai",
      name: "Google Gemini AI (@google/genai)",
      status: gemRes.ok && gemRes.structuredJsonValid ? "CONNECTED" : "FAILED",
      summary:
        gemRes.ok && gemRes.structuredJsonValid
          ? `Authenticated & minimal non-confidential JSON test passed on ${gemRes.model} (${gemRes.latencyMs}ms, ${gemRes.tokensUsed} tokens)`
          : sanitizeErrorMessage(gemRes.error || "Structured JSON response check failed"),
      details: {
        configuredPrimary: env.GEMINI_MODEL,
        configuredFallback: env.GEMINI_FALLBACK_MODEL,
        modelUsed: gemRes.model,
        primaryAvailable: gemRes.primaryAvailable,
        fallbackAvailable: gemRes.fallbackAvailable,
        structuredJsonValid: gemRes.structuredJsonValid,
        tokensUsed: gemRes.tokensUsed,
        latencyMs: gemRes.latencyMs,
      },
      troubleshooting:
        !gemRes.ok || !gemRes.primaryAvailable
          ? "Verify GEMINI_API_KEY validity, quota/billing status, and confirm GEMINI_MODEL / GEMINI_FALLBACK_MODEL are valid Gemini model IDs (e.g. gemini-2.5-flash, gemini-2.5-pro)."
          : undefined,
    });
  }

  // 10 & 11. SMTP Connectivity, Auth & Optional Test Email Send
  if (!isSmtpConfigured()) {
    services.push({
      key: "smtp_email",
      name: "SMTP Email (Nodemailer)",
      status: "NOT CONFIGURED",
      summary: "SMTP_HOST, SMTP_USER, or SMTP_PASSWORD is not set",
      troubleshooting: "Configure SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, and EMAIL_FROM in .env.",
    });
  } else {
    const smtpRes = await testSmtpConnection();
    const explicitRecipient = (options?.testEmailRecipient || env.SMTP_TEST_RECIPIENT || "").trim();

    if (!smtpRes.ok) {
      services.push({
        key: "smtp_email",
        name: "SMTP Email (Nodemailer)",
        status: "FAILED",
        summary: `SMTP auth/connect failed (${smtpRes.host}:${smtpRes.port}): ${sanitizeErrorMessage(smtpRes.error)}`,
        details: { host: smtpRes.host, port: smtpRes.port, secure: env.SMTP_SECURE },
        troubleshooting:
          "Check SMTP host/port/TLS flag (587 with SMTP_SECURE=false or 465 with SMTP_SECURE=true) and verify app-specific SMTP password.",
      });
    } else if (explicitRecipient) {
      try {
        const transporter = createSmtpTransporter();
        const info = await transporter.sendMail({
          from: env.EMAIL_FROM,
          to: explicitRecipient,
          subject: "[Kaishi AI DevOps] SMTP Integration Verification",
          text: `SMTP verification succeeded at ${new Date().toISOString()}. No confidential data included.`,
        });
        services.push({
          key: "smtp_email",
          name: "SMTP Email (Nodemailer)",
          status: "CONNECTED",
          summary: `SMTP authenticated & test email delivered to explicit test recipient (${smtpRes.host}:${smtpRes.port})`,
          details: {
            host: smtpRes.host,
            port: smtpRes.port,
            messageId: info.messageId,
            testEmailSent: true,
          },
        });
      } catch (sendErr) {
        services.push({
          key: "smtp_email",
          name: "SMTP Email (Nodemailer)",
          status: "FAILED",
          summary: `SMTP authenticated, but test send failed: ${sanitizeErrorMessage(sendErr instanceof Error ? sendErr.message : String(sendErr))}`,
          troubleshooting: "Verify EMAIL_FROM sender authorization/SPF/DKIM with your SMTP provider.",
        });
      }
    } else {
      services.push({
        key: "smtp_email",
        name: "SMTP Email (Nodemailer)",
        status: "CONNECTED",
        summary: `SMTP connectivity & authentication verified (${smtpRes.host}:${smtpRes.port}); test email delivery NOT TESTED (no SMTP_TEST_RECIPIENT configured)`,
        details: {
          host: smtpRes.host,
          port: smtpRes.port,
          secure: env.SMTP_SECURE,
          testEmailStatus: "NOT TESTED",
        },
      });
    }
  }

  // 12. Serverless Vercel Queues & Durable MongoDB Outbox Verification
  if (!dbHealth.connected) {
    services.push({
      key: "background_worker",
      name: "Serverless Queues & MongoDB Outbox",
      status: "NOT TESTED",
      summary: "Skipped because MongoDB connection failed",
    });
  } else {
    const testKey = `verify-queue-probe:${Date.now()}`;
    const probeWorkerId = `verify-probe-${process.pid}`;
    try {
      await connectDatabase();
      const { job, created } = await enqueueJob({
        type: "PERIODIC_RECONCILIATION",
        idempotencyKey: testKey,
        priority: 1,
        payload: { probe: true },
        skipQueuePublish: true,
      });
      const acquired = await acquireNextJob(probeWorkerId, ["PERIODIC_RECONCILIATION"]);
      const leaseRenewed = acquired
        ? await renewJobLease(acquired._id.toString(), probeWorkerId)
        : false;
      if (acquired) {
        await completeJob(acquired._id.toString(), probeWorkerId, { probeOk: true });
      }
      // Clean up temporary probe record so we leave zero test artifacts in production queue
      await BackgroundJobModel.deleteOne({ _id: job._id });

      const [queueHealth, settings] = await Promise.all([
        getQueueHealthSummary(),
        SystemSettingsModel.findOne({ key: "global" }).lean(),
      ]);

      const isGitHubActionsMode = env.JOB_PROCESSOR === "github-actions";
      const isVercelMode = env.JOB_PROCESSOR === "vercel";
      const cronConfigured = Boolean(env.CRON_SECRET && env.CRON_SECRET.length >= 16);
      const centralRepoConfigured = Boolean(env.CENTRAL_WORKER_REPOSITORY);
      const automationWorkflowPresent = fs.existsSync(
        /*turbopackIgnore: true*/ path.resolve(
          /*turbopackIgnore: true*/ process.cwd(),
          ".github/workflows/automation-worker.yml"
        )
      );
      const recoveryWorkflowPresent = fs.existsSync(
        /*turbopackIgnore: true*/ path.resolve(
          /*turbopackIgnore: true*/ process.cwd(),
          ".github/workflows/recovery-worker.yml"
        )
      );
      const vercelConfigPresent = fs.existsSync(
        /*turbopackIgnore: true*/ path.resolve(/*turbopackIgnore: true*/ process.cwd(), "vercel.json")
      );
      const workerAlive = settings?.workerHeartbeatAt
        ? Date.now() - new Date(settings.workerHeartbeatAt).getTime() < 90_000
        : false;

      const queueOk = Boolean(created && acquired && leaseRenewed);
      services.push({
        key: "background_worker",
        name: isGitHubActionsMode
          ? "Zero-Cost Worker (GitHub Actions + MongoDB Queue)"
          : isVercelMode
            ? "Serverless Queues (Vercel Queues + MongoDB Outbox)"
            : "Background Worker & MongoDB Job Queue",
        status: queueOk ? "CONNECTED" : "FAILED",
        summary: queueOk
          ? isGitHubActionsMode
            ? `Zero-cost GitHub Actions worker active (centralRepo=${env.CENTRAL_WORKER_REPOSITORY || "unset"}, workflows=${automationWorkflowPresent && recoveryWorkflowPresent ? "present" : "missing"}, FREE_TIER_MODE=${env.FREE_TIER_MODE}); MongoDB atomic queue verified`
            : isVercelMode
              ? `Vercel Queues serverless mode active (vercel.json=${vercelConfigPresent ? "present" : "missing"}, CRON_SECRET=${cronConfigured ? "configured" : "unset"}); MongoDB outbox atomic lifecycle verified`
              : `Durable queue atomic enqueue/acquire/lease/complete verified; local worker is ${workerAlive ? "RUNNING" : "NOT RUNNING"}`
          : "Queue lifecycle self-test did not acquire probe job",
        details: {
          jobProcessor: env.JOB_PROCESSOR,
          freeTierMode: env.FREE_TIER_MODE,
          centralWorkerRepository: env.CENTRAL_WORKER_REPOSITORY || null,
          automationWorkflowPresent,
          recoveryWorkflowPresent,
          vercelConfigPresent,
          cronSecretConfigured: cronConfigured,
          queueLifecycleVerified: queueOk,
          lastWebhookProcessedAt: settings?.lastWebhookProcessedAt ?? null,
          lastReconciliationAt: settings?.lastReconciliationAt ?? null,
          lastWorkerCompletedAt: settings?.githubActionsDispatch?.lastWorkerCompletedAt ?? null,
          workerDaemonAlive: workerAlive,
          queueHealth,
        },
        troubleshooting:
          isGitHubActionsMode && !centralRepoConfigured
            ? "Set CENTRAL_WORKER_REPOSITORY=owner/repo in Vercel Environment Variables so webhooks automatically trigger .github/workflows/automation-worker.yml."
            : isVercelMode && !cronConfigured
              ? "Set CRON_SECRET (at least 16 random characters) in Vercel Environment Variables to protect /api/cron/reconcile."
              : !isGitHubActionsMode && !isVercelMode && !workerAlive
                ? "Set JOB_PROCESSOR=github-actions for zero-cost serverless deployment, or start local dev worker with `npm run dev:worker`."
                : undefined,
      });
    } catch (err) {
      await BackgroundJobModel.deleteOne({ idempotencyKey: testKey }).catch(() => {});
      services.push({
        key: "background_worker",
        name: "Serverless Queues & MongoDB Outbox",
        status: "FAILED",
        summary: sanitizeErrorMessage(err instanceof Error ? err.message : String(err)),
      });
    }
  }

  // 15. Secret Files & Git Ignore Audit
  if (options?.includeGitCheck ?? true) {
    try {
      const sensitiveCandidates = [".env", ".env.local", "secrets/github-app.pem"];
      const existingSensitive = sensitiveCandidates.filter((f) =>
        fs.existsSync(/*turbopackIgnore: true*/ path.resolve(/*turbopackIgnore: true*/ process.cwd(), f))
      );

      let trackedSecrets: string[] = [];
      try {
        const { stdout } = await execFileAsync("git", ["ls-files", ...sensitiveCandidates]);
        trackedSecrets = stdout
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean);
      } catch {
        trackedSecrets = [];
      }

      const ignoredResults: string[] = [];
      for (const f of existingSensitive) {
        try {
          await execFileAsync("git", ["check-ignore", "-q", f]);
          ignoredResults.push(f);
        } catch {
          // Not ignored!
        }
      }

      const unignored = existingSensitive.filter((f) => !ignoredResults.includes(f));
      const clean = trackedSecrets.length === 0 && unignored.length === 0;

      services.push({
        key: "git_secret_safety",
        name: "Git Secret Exclusion Audit",
        status: clean ? "CONNECTED" : "FAILED",
        summary: clean
          ? `All present secret files (${existingSensitive.join(", ") || "none"}) are excluded by .gitignore and untracked in Git`
          : `Untracked/unignored secret exposure risk detected`,
        details: {
          presentSecretFiles: existingSensitive,
          trackedSecrets,
          unignoredSecrets: unignored,
        },
        troubleshooting: !clean
          ? "Ensure .env, .env.*, and secrets/ are listed in .gitignore and remove tracked secrets with `git rm --cached`."
          : undefined,
      });
    } catch {
      services.push({
        key: "git_secret_safety",
        name: "Git Secret Exclusion Audit",
        status: "NOT TESTED",
        summary: "Git CLI unavailable in this runtime",
      });
    }
  }

  return {
    timestamp: new Date().toISOString(),
    autoMergeEnabled: env.AUTO_MERGE_ENABLED,
    killSwitchActive: env.AUTOMATION_KILL_SWITCH,
    services,
  };
}
