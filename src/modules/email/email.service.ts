import nodemailer, { type Transporter } from "nodemailer";
import { connectDatabase } from "@/lib/database/connection";
import { getEnv } from "@/config/env";
import {
  AIReviewModel,
  ConflictReportModel,
  DeveloperModel,
  EmailNotificationModel,
  PullRequestModel,
  RepositoryModel,
  SystemSettingsModel,
  UserModel,
  type EmailTemplateType,
} from "@/models";
import { recordActivityLog } from "@/modules/audit/audit.service";
import { sanitizeRegexInput } from "@/utils/format";
import { logger } from "@/lib/logger";

export function isSmtpConfigured(): boolean {
  const env = getEnv();
  return Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASSWORD);
}

export function isHttpEmailProviderConfigured(): boolean {
  const env = getEnv();
  return Boolean(env.EMAIL_HTTP_PROVIDER_URL && env.EMAIL_HTTP_PROVIDER_API_KEY);
}

export function isAnyEmailTransportConfigured(): boolean {
  return isSmtpConfigured() || isHttpEmailProviderConfigured();
}

export async function sendViaHttpEmailProvider(input: {
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<{ messageId: string }> {
  const env = getEnv();
  if (!env.EMAIL_HTTP_PROVIDER_URL || !env.EMAIL_HTTP_PROVIDER_API_KEY) {
    throw new Error("HTTPS email provider fallback is not configured");
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  if (typeof timeout.unref === "function") timeout.unref();

  try {
    const res = await fetch(env.EMAIL_HTTP_PROVIDER_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.EMAIL_HTTP_PROVIDER_API_KEY}`,
      },
      body: JSON.stringify({
        from: input.from,
        to: [input.to],
        subject: input.subject,
        html: input.html,
        text: input.text,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const bodyText = await res.text().catch(() => "");
      throw new Error(
        `HTTPS email provider responded with HTTP ${res.status}: ${bodyText.slice(0, 300)}`
      );
    }

    const data = (await res.json().catch(() => ({}))) as {
      id?: string;
      messageId?: string;
    };
    return {
      messageId: data.id || data.messageId || `http-email-${Date.now()}`,
    };
  } finally {
    clearTimeout(timeout);
  }
}


export async function getEmailsSentTodayCount(): Promise<number> {
  const startOfUtcDay = new Date();
  startOfUtcDay.setUTCHours(0, 0, 0, 0);
  return EmailNotificationModel.countDocuments({
    status: "SENT",
    sentAt: { $gte: startOfUtcDay },
  });
}

export async function isDailyEmailLimitReached(maxDailyEmails?: number): Promise<{
  reached: boolean;
  sentToday: number;
  limit: number;
}> {
  const env = getEnv();
  const limit = maxDailyEmails ?? env.MAX_DAILY_EMAILS;
  const sentToday = await getEmailsSentTodayCount();
  return {
    reached: sentToday >= limit,
    sentToday,
    limit,
  };
}

export function createSmtpTransporter(): Transporter {
  const env = getEnv();
  return nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    auth: {
      user: env.SMTP_USER,
      pass: env.SMTP_PASSWORD,
    },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
}

export async function testSmtpConnection(): Promise<{
  ok: boolean;
  host?: string;
  port?: number;
  error?: string;
}> {
  const env = getEnv();
  if (!isSmtpConfigured()) {
    return { ok: false, error: "SMTP credentials are not configured" };
  }
  try {
    const transporter = createSmtpTransporter();
    await transporter.verify();
    return { ok: true, host: env.SMTP_HOST, port: env.SMTP_PORT };
  } catch (err) {
    return {
      ok: false,
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      error: err instanceof Error ? err.message : "SMTP verification failed",
    };
  }
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface EmailAIReviewSummary {
  summary: string;
  riskLevel: string;
  reviewScore: number;
  conflictExplanation?: string;
  recommendedAction?: string;
  findings: Array<{
    severity: string;
    category: string;
    file: string;
    line: number;
    title: string;
    recommendation: string;
  }>;
}

export function renderNotificationEmail(input: {
  templateType: EmailTemplateType;
  developerName: string;
  repositoryName: string;
  prNumber: number;
  sourceBranch: string;
  destinationBranch: string;
  prUrl: string;
  dashboardUrl?: string;
  conflictingFiles?: string[];
  aiReview?: EmailAIReviewSummary;
  details?: string;
  detectedAt: string;
}): { subject: string; html: string; text: string } {
  const titleMap: Record<EmailTemplateType, { badge: string; heading: string; action: string }> = {
    MERGE_CONFLICT: {
      badge: "[Action Required] Merge Conflict Detected",
      heading: "Merge Conflict Detected",
      action: `Update '${input.sourceBranch}' with the latest '${input.destinationBranch}' branch, resolve the conflicting files, verify tests, and push your changes.`,
    },
    AI_REVIEW_REPORT: {
      badge: "[AI Review] Code Review & Fixes",
      heading: "Gemini AI Code Review Report",
      action:
        "Review the AI findings and recommended fixes below, apply the required changes to your branch, and push an updated commit.",
    },
    CI_FAILURE: {
      badge: "[Action Required] CI Checks Failed",
      heading: "Required CI/CD Checks Failed",
      action: "Inspect the failing workflow runs in GitHub Actions, resolve the build/test errors, and push a fix.",
    },
    SECURITY_FINDINGS: {
      badge: "[Security Alert] Findings Require Action",
      heading: "Security Findings Detected",
      action: "Review the deterministic security findings in the Kaishi AI DevOps dashboard and remediate before merging.",
    },
    CHANGES_REQUESTED: {
      badge: "[Action Required] Changes Requested",
      heading: "Reviewer Requested Changes",
      action: "Address the reviewer comments on GitHub and request a follow-up review.",
    },
    MERGE_ELIGIBLE: {
      badge: "[Ready] Pull Request Eligible for Merge",
      heading: "Pull Request Passed All Policies",
      action: "Your Pull Request satisfies all branch, CI, approval, and security policies and is ready for merge.",
    },
    AUTO_MERGE_SUCCEEDED: {
      badge: "[Merged] Pull Request Automatically Merged",
      heading: "Automatic Merge Completed",
      action: "No further action required. Your changes have been merged cleanly.",
    },
    AUTO_MERGE_FAILED: {
      badge: "[Action Required] Automatic Merge Failed",
      heading: "Automatic Merge Could Not Complete",
      action: "Check branch protection rules, status checks, or conflict state and retry from the dashboard.",
    },
  };

  const meta = titleMap[input.templateType];
  const subject = `${meta.badge} — ${input.repositoryName} PR #${input.prNumber}`;

  const conflictListHtml =
    input.conflictingFiles && input.conflictingFiles.length > 0
      ? `<div style="margin:16px 0;padding:12px 16px;background:#fef2f2;border:1px solid #fecaca;border-radius:6px;">
          <p style="margin:0 0 8px;font-weight:600;color:#991b1b;font-size:13px;">Conflicting Files</p>
          <ul style="margin:0;padding-left:18px;color:#7f1d1d;font-family:monospace;font-size:12px;">
            ${input.conflictingFiles.map((f) => `<li>${escapeHtml(f)}</li>`).join("")}
          </ul>
        </div>`
      : "";

  const severityColor = (sev: string) => {
    const s = sev.toUpperCase();
    if (s === "CRITICAL" || s === "HIGH") return "#b91c1c";
    if (s === "MEDIUM") return "#b45309";
    return "#334155";
  };

  // Render AI Review summary + "What to Fix" checklist (omits raw code snippets for security)
  const aiReviewHtml = input.aiReview
    ? `<div style="margin:16px 0;padding:14px 16px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:6px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <span style="font-weight:600;color:#0f172a;font-size:13px;">AI Code Review &amp; What to Fix</span>
          <span style="font-family:monospace;font-size:12px;color:#475569;">Score: ${input.aiReview.reviewScore}/100 • Risk: ${escapeHtml(input.aiReview.riskLevel)}</span>
        </div>
        <p style="margin:0 0 10px;font-size:13px;color:#334155;line-height:1.5;">${escapeHtml(input.aiReview.summary)}</p>
        ${
          input.aiReview.conflictExplanation
            ? `<div style="margin:0 0 10px;padding:8px 10px;background:#fff7ed;border:1px solid #fed7aa;border-radius:4px;font-size:12px;color:#9a3412;">
                <strong>Conflict Guidance:</strong> ${escapeHtml(input.aiReview.conflictExplanation)}
              </div>`
            : ""
        }
        ${
          input.aiReview.findings.length > 0
            ? `<p style="margin:8px 0 6px;font-weight:600;font-size:12px;color:#0f172a;">Items to Fix (${input.aiReview.findings.length}):</p>
               <ol style="margin:0;padding-left:18px;font-size:12px;color:#1e293b;">
                 ${input.aiReview.findings
                   .slice(0, 10)
                   .map(
                     (f) =>
                       `<li style="margin-bottom:8px;line-height:1.45;">
                          <strong style="color:${severityColor(f.severity)};">[${escapeHtml(f.severity)} • ${escapeHtml(f.category)}]</strong>
                          <strong>${escapeHtml(f.title)}</strong>
                          <span style="font-family:monospace;color:#64748b;"> (${escapeHtml(f.file)}${f.line > 0 ? `:${f.line}` : ""})</span><br/>
                          <span style="color:#334155;">Fix: ${escapeHtml(f.recommendation)}</span>
                        </li>`
                   )
                   .join("")}
               </ol>`
            : `<p style="margin:6px 0 0;font-size:12px;color:#047857;">No code defects flagged by Gemini AI for this commit.</p>`
        }
      </div>`
    : "";

  const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">
    <div style="background:#0f172a;padding:18px 24px;color:#f8fafc;">
      <div style="font-size:12px;letter-spacing:0.06em;text-transform:uppercase;color:#f97316;font-weight:600;">Kaishi AI DevOps</div>
      <h1 style="margin:6px 0 0;font-size:18px;font-weight:600;">${escapeHtml(meta.heading)}</h1>
    </div>
    <div style="padding:24px;">
      <p style="margin:0 0 16px;font-size:14px;">Hello ${escapeHtml(input.developerName)},</p>
      <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:16px;">
        <tr><td style="padding:6px 0;color:#64748b;width:140px;">Repository</td><td style="padding:6px 0;font-weight:600;">${escapeHtml(input.repositoryName)}</td></tr>
        <tr><td style="padding:6px 0;color:#64748b;">Pull Request</td><td style="padding:6px 0;font-weight:600;">#${input.prNumber}</td></tr>
        <tr><td style="padding:6px 0;color:#64748b;">Branches</td><td style="padding:6px 0;font-family:monospace;">${escapeHtml(input.sourceBranch)} &rarr; ${escapeHtml(input.destinationBranch)}</td></tr>
        <tr><td style="padding:6px 0;color:#64748b;">Detected At</td><td style="padding:6px 0;">${escapeHtml(input.detectedAt)}</td></tr>
      </table>
      ${input.details ? `<p style="margin:0 0 16px;font-size:13px;color:#334155;">${escapeHtml(input.details)}</p>` : ""}
      ${conflictListHtml}
      ${aiReviewHtml}
      <div style="margin:16px 0;padding:12px 16px;background:#f1f5f9;border-radius:6px;font-size:13px;color:#1e293b;">
        <strong>Recommended Next Action:</strong><br/>${escapeHtml(meta.action)}
      </div>
      <div style="margin-top:20px;">
        <a href="${escapeHtml(input.prUrl)}" style="display:inline-block;padding:10px 16px;background:#0f172a;color:#ffffff;text-decoration:none;border-radius:6px;font-size:13px;font-weight:500;">Open GitHub PR</a>
      </div>
    </div>
    <div style="padding:14px 24px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;">
      Kaishi Innovations • Kaishi AI DevOps Platform. Confidential source code is intentionally omitted from email notifications.
    </div>
  </div>
</body>
</html>`;

  const aiTextLines = input.aiReview
    ? [
        "",
        `AI Review (Score: ${input.aiReview.reviewScore}/100, Risk: ${input.aiReview.riskLevel}):`,
        input.aiReview.summary,
        ...(input.aiReview.conflictExplanation
          ? [`Conflict Guidance: ${input.aiReview.conflictExplanation}`]
          : []),
        ...(input.aiReview.findings.length > 0
          ? [
              "What to Fix:",
              ...input.aiReview.findings
                .slice(0, 10)
                .map(
                  (f, idx) =>
                    `${idx + 1}. [${f.severity}/${f.category}] ${f.title} (${f.file}${f.line > 0 ? `:${f.line}` : ""}) -> Fix: ${f.recommendation}`
                ),
            ]
          : ["No code defects flagged by Gemini AI."]),
      ]
    : [];

  const text = [
    subject,
    "",
    `Hello ${input.developerName},`,
    `Repository: ${input.repositoryName}`,
    `Pull Request: #${input.prNumber}`,
    `Branches: ${input.sourceBranch} -> ${input.destinationBranch}`,
    `Detected At: ${input.detectedAt}`,
    input.conflictingFiles?.length
      ? `Conflicting Files: ${input.conflictingFiles.join(", ")}`
      : "",
    ...aiTextLines,
    "",
    `Recommended Next Action: ${meta.action}`,
    `GitHub PR: ${input.prUrl}`,
  ]
    .filter(Boolean)
    .join("\n");

  return { subject, html, text };
}

export async function sendDeveloperPRNotification(input: {
  pullRequestId: string;
  templateType: EmailTemplateType;
  headSha: string;
  conflictingFiles?: string[];
  details?: string;
  manualOverride?: boolean;
  transportOverride?: Pick<Transporter, "sendMail">;
}): Promise<{
  status: "SENT" | "UNAVAILABLE" | "SKIPPED" | "FAILED";
  messageId?: string;
  error?: string;
}> {
  await connectDatabase();
  const env = getEnv();

  const pr = await PullRequestModel.findById(input.pullRequestId);
  if (!pr) return { status: "SKIPPED", error: "PR not found" };

  const [repo, settings] = await Promise.all([
    RepositoryModel.findById(pr.repositoryId),
    SystemSettingsModel.findOne({ key: "global" }),
  ]);
  if (!repo) return { status: "SKIPPED", error: "Repository not found" };

  const dedupKey = input.manualOverride
    ? `${input.templateType}:${pr._id.toString()}:${input.headSha}:manual:${Date.now()}`
    : `${input.templateType}:${pr._id.toString()}:${input.headSha}`;

  // Deduplication check
  const existingNotif = await EmailNotificationModel.findOne({
    deduplicationKey: dedupKey,
  });
  if (existingNotif) {
    return { status: "SKIPPED" };
  }

  // Look up VERIFIED email only — never guess or use unverified git commit emails
  const authorRegex = new RegExp(`^${sanitizeRegexInput(pr.authorUsername)}$`, "i");
  const developer = await DeveloperModel.findOne({
    organizationId: repo.organizationId,
    githubUsername: authorRegex,
  });

  let verifiedEmail: string | undefined;
  let recipientName = developer?.name || pr.authorUsername;

  if (developer?.emailVerified && developer.verifiedEmail) {
    verifiedEmail = developer.verifiedEmail;
  } else {
    const staffUser = await UserModel.findOne({
      githubUsername: authorRegex,
      status: "ACTIVE",
    }).lean();
    if (staffUser?.email) {
      verifiedEmail = staffUser.email;
      recipientName = staffUser.name;
      // Keep Developer record synced with verified staff profile email
      if (developer && !developer.emailVerified) {
        await DeveloperModel.updateOne(
          { _id: developer._id },
          {
            $set: {
              name: staffUser.name,
              verifiedEmail: staffUser.email,
              emailVerified: true,
              emailSource: "STAFF_PROFILE",
            },
          }
        ).catch(() => {});
      }
    }
  }

  // Check developer notification preferences (global & per-event)
  const prefKeyByTemplate: Record<
    EmailTemplateType,
    keyof NonNullable<typeof developer>["notificationPreferences"]
  > = {
    MERGE_CONFLICT: "onConflict",
    AI_REVIEW_REPORT: "onChangesRequested",
    CI_FAILURE: "onCiFailure",
    SECURITY_FINDINGS: "onSecurityFinding",
    CHANGES_REQUESTED: "onChangesRequested",
    MERGE_ELIGIBLE: "onMergeEligible",
    AUTO_MERGE_SUCCEEDED: "onAutoMerge",
    AUTO_MERGE_FAILED: "onAutoMerge",
  };
  const prefKey = prefKeyByTemplate[input.templateType];
  const eventPrefEnabled = developer?.notificationPreferences?.[prefKey] ?? true;

  if (
    developer &&
    (!developer.notificationPreferences.emailEnabled || !eventPrefEnabled) &&
    !input.manualOverride
  ) {
    await EmailNotificationModel.create({
      organizationId: repo.organizationId,
      repositoryId: repo._id,
      pullRequestId: pr._id,
      developerId: developer._id,
      recipientUsername: pr.authorUsername,
      recipientEmail: verifiedEmail,
      templateType: input.templateType,
      deduplicationKey: dedupKey,
      subject: `[Skipped] ${repo.name} PR #${pr.prNumber}`,
      status: "SKIPPED",
    });
    return { status: "SKIPPED" };
  }

  // Enrich email with latest completed AI Review ("What to Fix") and conflict files if available
  const [latestAiReview, latestConflict] = await Promise.all([
    AIReviewModel.findOne({
      pullRequestId: pr._id,
      headSha: input.headSha,
      status: "COMPLETED",
    })
      .sort({ createdAt: -1 })
      .lean(),
    input.conflictingFiles && input.conflictingFiles.length > 0
      ? Promise.resolve(null)
      : ConflictReportModel.findOne({
          pullRequestId: pr._id,
          headSha: input.headSha,
          state: { $in: ["CONFLICT_DETECTED", "RESOLUTION_REQUIRED"] },
        })
          .sort({ createdAt: -1 })
          .lean(),
  ]);

  const conflictingFiles =
    input.conflictingFiles && input.conflictingFiles.length > 0
      ? input.conflictingFiles
      : latestConflict?.conflictingFiles?.map((f) => f.path);

  const aiReviewForEmail: EmailAIReviewSummary | undefined = latestAiReview
    ? {
        summary: latestAiReview.summary,
        riskLevel: latestAiReview.riskLevel,
        reviewScore: latestAiReview.reviewScore,
        conflictExplanation: latestAiReview.conflictExplanation || undefined,
        recommendedAction: latestAiReview.recommendedAction,
        findings: (latestAiReview.findings || []).map((f) => ({
          severity: f.severity,
          category: f.category,
          file: f.file,
          line: f.line,
          title: f.title,
          recommendation: f.recommendation,
        })),
      }
    : undefined;

  const dashboardUrl = `${env.APP_URL.replace(/\/$/, "")}/pull-requests/${pr._id.toString()}`;
  const rendered = renderNotificationEmail({
    templateType: input.templateType,
    developerName: recipientName,
    repositoryName: repo.name,
    prNumber: pr.prNumber,
    sourceBranch: pr.sourceBranch,
    destinationBranch: pr.destinationBranch,
    prUrl: pr.htmlUrl,
    dashboardUrl,
    conflictingFiles,
    aiReview: aiReviewForEmail,
    details: input.details,
    detectedAt: new Date().toISOString(),
  });

  if (!verifiedEmail) {
    await EmailNotificationModel.create({
      organizationId: repo.organizationId,
      repositoryId: repo._id,
      pullRequestId: pr._id,
      developerId: developer?._id,
      recipientUsername: pr.authorUsername,
      templateType: input.templateType,
      deduplicationKey: dedupKey,
      subject: rendered.subject,
      status: "UNAVAILABLE",
      errorMessage:
        "No verified developer email address available; notification published to GitHub only.",
    });

    await recordActivityLog({
      organizationId: repo.organizationId,
      repositoryId: repo._id,
      pullRequestId: pr._id,
      category: "EMAIL",
      severity: "WARNING",
      title: `Email Unavailable for @${pr.authorUsername}`,
      description: `No verified email profile found for PR #${pr.prNumber}. Reported via GitHub comment instead.`,
    });

    return {
      status: "UNAVAILABLE",
      error: "No verified email address configured for developer",
    };
  }

  const emailGlobalEnabled =
    (settings?.emailNotificationsGlobalEnabled ?? env.EMAIL_NOTIFICATIONS_ENABLED) ||
    Boolean(input.transportOverride);

  if (
    !emailGlobalEnabled ||
    (!input.transportOverride && !isAnyEmailTransportConfigured())
  ) {
    await EmailNotificationModel.create({
      organizationId: repo.organizationId,
      repositoryId: repo._id,
      pullRequestId: pr._id,
      developerId: developer?._id,
      recipientUsername: pr.authorUsername,
      recipientEmail: verifiedEmail,
      templateType: input.templateType,
      deduplicationKey: dedupKey,
      subject: rendered.subject,
      status: "UNAVAILABLE",
      errorMessage: "Email delivery (SMTP and HTTPS fallback) is disabled or not configured.",
    });
    return { status: "UNAVAILABLE", error: "Email delivery is disabled or unconfigured" };
  }

  // Enforce daily free-tier Gmail SMTP sending cap (never exceed configured daily limit)
  const dailyEmailCap = settings?.freeTierLimits?.maxDailyEmails ?? env.MAX_DAILY_EMAILS;
  if (!input.transportOverride && (settings?.freeTierLimits?.freeTierMode ?? env.FREE_TIER_MODE)) {
    const emailBudget = await isDailyEmailLimitReached(dailyEmailCap);
    if (emailBudget.reached) {
      await EmailNotificationModel.create({
        organizationId: repo.organizationId,
        repositoryId: repo._id,
        pullRequestId: pr._id,
        developerId: developer?._id,
        recipientUsername: pr.authorUsername,
        recipientEmail: verifiedEmail,
        templateType: input.templateType,
        deduplicationKey: dedupKey,
        subject: rendered.subject,
        status: "SKIPPED",
        errorMessage: `Daily free-tier email limit reached (${emailBudget.sentToday}/${emailBudget.limit}); notification retained on GitHub PR.`,
      });
      logger.warn(
        { sentToday: emailBudget.sentToday, limit: emailBudget.limit },
        "Daily Gmail SMTP free-tier limit reached; skipping email delivery"
      );
      return {
        status: "SKIPPED",
        error: `Daily email sending limit (${emailBudget.sentToday}/${emailBudget.limit}) reached`,
      };
    }
  }

  const record = await EmailNotificationModel.create({
    organizationId: repo.organizationId,
    repositoryId: repo._id,
    pullRequestId: pr._id,
    developerId: developer?._id,
    recipientUsername: pr.authorUsername,
    recipientEmail: verifiedEmail,
    templateType: input.templateType,
    deduplicationKey: dedupKey,
    subject: rendered.subject,
    status: "PENDING",
  });

  try {
    let messageId: string | undefined;

    if (input.transportOverride || isSmtpConfigured()) {
      try {
        const transporter = input.transportOverride ?? createSmtpTransporter();
        const info = await transporter.sendMail({
          from: env.EMAIL_FROM,
          to: verifiedEmail,
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.text,
        });
        messageId = info.messageId;
      } catch (smtpErr) {
        if (!input.transportOverride && isHttpEmailProviderConfigured()) {
          logger.warn(
            {
              err: smtpErr instanceof Error ? smtpErr.message : String(smtpErr),
              recipientUsername: pr.authorUsername,
            },
            "SMTP delivery failed on serverless runtime; falling back to HTTPS email provider"
          );
          const httpInfo = await sendViaHttpEmailProvider({
            from: env.EMAIL_FROM,
            to: verifiedEmail,
            subject: rendered.subject,
            html: rendered.html,
            text: rendered.text,
          });
          messageId = httpInfo.messageId;
        } else {
          throw smtpErr;
        }
      }
    } else if (isHttpEmailProviderConfigured()) {
      const httpInfo = await sendViaHttpEmailProvider({
        from: env.EMAIL_FROM,
        to: verifiedEmail,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
      });
      messageId = httpInfo.messageId;
    }

    await EmailNotificationModel.updateOne(
      { _id: record._id },
      {
        $set: {
          status: "SENT",
          messageId,
          sentAt: new Date(),
        },
      }
    );

    return { status: "SENT", messageId };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    logger.error(
      { err: errMsg, recipientUsername: pr.authorUsername },
      "Email notification delivery failed"
    );

    await EmailNotificationModel.updateOne(
      { _id: record._id },
      {
        $set: {
          status: "FAILED",
          errorMessage: errMsg.slice(0, 1000),
        },
        $inc: { retryCount: 1 },
      }
    );

    return { status: "FAILED", error: errMsg };
  }
}

