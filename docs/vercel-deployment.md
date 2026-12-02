# Vercel-Only Serverless Deployment Guide

Kaishi AI DevOps runs as a **single Vercel project** with **zero Railway, VPS, Docker, Redis, BullMQ, or persistent background worker hosting**.

## Architecture Overview

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| Web UI & API | Next.js App Router on Vercel Functions (`nodejs` runtime) | Dashboard, Auth.js sessions, GitHub webhook ingress |
| Event-Driven Background Processing | **Vercel Queues** (`@vercel/queue`) + `vercel.json` `queue/v2beta` triggers | Async processing of webhooks, repo sync, PR analysis, conflict checks, Gemini AI reviews, policy/auto-merge, and email alerts |
| Durable State & Transactional Outbox | **MongoDB Atlas** (Mongoose) | Persists job state, idempotency keys, retries, audit logs, PR reviews, and outbox recovery records |
| Scheduled Recovery | **Vercel Cron Jobs** (`GET /api/cron/reconcile`) | Recovers unpublished outbox events, expired leases, missed PRs, unknown mergeability retries, and prunes expired records |
| Conflict Detection | GitHub REST + GraphQL APIs | Serverless conflict detection with zero dependency on a local `git` executable |
| Email Delivery | Nodemailer SMTP + optional HTTPS Email Provider fallback | Async queued delivery to verified developer emails only |

### Queue Topics & Consumer Routes

All consumer routes are declared in [`vercel.json`](../vercel.json) with `experimentalTriggers` (`type: "queue/v2beta"`), which automatically makes them **private** on Vercel (public HTTP requests are rejected by Vercel's queue runtime):

| Topic | Consumer Route | Handled Job Types |
| :--- | :--- | :--- |
| `kaishi-webhooks` | `src/app/api/queues/webhooks/route.ts` | `WEBHOOK_PROCESSING`, `REPOSITORY_SYNC`, `PERIODIC_RECONCILIATION` |
| `kaishi-pr-analysis` | `src/app/api/queues/pr-analysis/route.ts` | `PULL_REQUEST_ANALYSIS`, `CONFLICT_DETECTION`, `CI_STATUS_CHECK` |
| `kaishi-ai-review` | `src/app/api/queues/ai-review/route.ts` | `AI_CODE_REVIEW` |
| `kaishi-merge` | `src/app/api/queues/merge/route.ts` | `POLICY_EVALUATION`, `AUTO_MERGE` |
| `kaishi-email` | `src/app/api/queues/email/route.ts` | `EMAIL_NOTIFICATION` |

---

## Vercel Plan Limits & Commercial-Use Restrictions

Before deploying, review Vercel's plan policies (verified against official Vercel documentation):

| Capability | Vercel Hobby (`$0/mo`) | Vercel Pro (`$20/user/mo`) |
| :--- | :--- | :--- |
| **Commercial / Production SaaS Use** | **Strictly non-commercial** (personal testing, hobby, learning only) | **Required** for commercial, business, or public SaaS production apps |
| **Cron Job Frequency** | **Once per day minimum** (e.g., `0 3 * * *`, with up to ~1h execution jitter). Sub-daily cron schedules fail deployment on Hobby. | Per-minute precision (e.g., `*/5 * * * *` or `*/15 * * * *`) |
| **Vercel Queues** | Included within monthly Hobby caps; paused if caps are exceeded | Higher included quotas + on-demand scaling |
| **Serverless Function `maxDuration`** | Up to 60s (with Fluid Compute) | Up to 300s–800s (with Fluid Compute) |

> **Default `vercel.json` configuration**: Ships with `"schedule": "0 3 * * *"` so it deploys cleanly on **both Hobby (personal testing) and Pro**. When deploying commercially on Vercel Pro, you may update `vercel.json` to `"schedule": "*/10 * * * *"` or `"*/15 * * * *"` for faster reconciliation. Normal Pull Request processing is always immediate via **Vercel Queues** — never dependent on Cron frequency.

---

## Step 1: Prepare MongoDB Atlas

1. Create **separate** databases (or clusters) for **Production** and **Preview/Development** so preview deployments never touch production data.
2. In MongoDB Atlas **Network Access**, allow connections from Vercel serverless egress IPs (typically `0.0.0.0/0` with strong SCRAM-SHA-256 credentials or Atlas AWS PrivateLink on Enterprise).
3. Copy your `MONGODB_URI` connection string (e.g., `mongodb+srv://user:pass@cluster.mongodb.net/kaishi_prod?retryWrites=true&w=majority`).

---

## Step 2: Configure Environment Variables in Vercel

In **Vercel Project → Settings → Environment Variables**, configure the following variables (use **Production** scope for production credentials and separate values for **Preview**):

### Required Core Variables
| Variable | Example / Notes |
| :--- | :--- |
| `APP_URL` | `https://your-project.vercel.app` (or your custom domain) |
| `AUTH_URL` | Same as `APP_URL` |
| `AUTH_SECRET` | `openssl rand -base64 32` (32+ chars) |
| `ENCRYPTION_MASTER_KEY` | `openssl rand -hex 32` (64 hex chars / 256-bit key) |
| `MONGODB_URI` | Production MongoDB Atlas URI (use a separate dev DB for Preview!) |
| `JOB_PROCESSOR` | `vercel` |
| `CRON_SECRET` | `openssl rand -hex 32` (protects `GET /api/cron/reconcile`) |
| `ALLOW_PREVIEW_AUTOMATION` | `false` (blocks webhooks, queue consumers, and cron in Preview deployments) |
| `AUTO_MERGE_ENABLED` | `false` (keep disabled by default until policies & branch protection are verified) |
| `AUTOMATION_KILL_SWITCH` | `false` |

### Administrator Bootstrap & Multi-Tenant OAuth
| Variable | Example / Notes |
| :--- | :--- |
| `INITIAL_ADMIN_EMAIL` | Your default Super Admin login email |
| `INITIAL_ADMIN_PASSWORD` | Strong password (12+ chars) |
| `INITIAL_ADMIN_NAME` | `Platform Super Admin` |
| `AUTH_GITHUB_ID` | Optional: GitHub OAuth App Client ID for multi-tenant GitHub login |
| `AUTH_GITHUB_SECRET` | Optional: GitHub OAuth App Client Secret |
| `SUPER_ADMIN_GITHUB_USER_ID` | Optional: Immutable numeric GitHub User ID permitted to hold `SUPER_ADMIN` via GitHub OAuth |

### GitHub App Credentials (No `.pem` file path required on Vercel)
| Variable | Example / Notes |
| :--- | :--- |
| `GITHUB_APP_ID` | Numeric GitHub App ID |
| `GITHUB_APP_SLUG` | Your GitHub App slug (e.g., `kaishi-ai-devops`) |
| `GITHUB_APP_PRIVATE_KEY` | Paste the **multiline PEM** directly in Vercel's env editor, OR `\n`-escaped single-line PEM, OR base64-encoded PEM (`base64 -i secrets/github-app.pem \| tr -d '\n'`) |
| `GITHUB_WEBHOOK_SECRET` | Same secret configured in GitHub App → Webhook Secret |

> You may alternatively leave `GITHUB_APP_*` unset in env and configure/rotate them inside **Dashboard → Integrations** (encrypted with AES-256-GCM in MongoDB).

### Google Gemini AI
| Variable | Example / Notes |
| :--- | :--- |
| `GEMINI_API_KEY` | Google AI Studio / Gemini API key |
| `GEMINI_MODEL` | `gemini-2.5-flash` |
| `GEMINI_FALLBACK_MODEL` | `gemini-2.5-pro` |
| `AI_REVIEW_ENABLED` | `true` |

### Email Notifications (SMTP + Optional HTTPS Fallback)
| Variable | Example / Notes |
| :--- | :--- |
| `EMAIL_NOTIFICATIONS_ENABLED` | `true` |
| `EMAIL_FROM` | `Kaishi AI DevOps <noreply@your-domain.com>` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD` | Nodemailer SMTP credentials (e.g., port `465` with `SMTP_SECURE=true` or `587` with `SMTP_SECURE=false`) |
| `EMAIL_HTTP_PROVIDER_URL` | Optional HTTPS fallback endpoint (e.g., `https://api.resend.com/emails`) |
| `EMAIL_HTTP_PROVIDER_API_KEY` | Optional Bearer API key for HTTPS email fallback |

---

## Step 3: Deploy to Vercel

1. Connect the repository to **Vercel** (Framework Preset: **Next.js**, Output Directory: leave **default / blank**, Build Command: `npm run build`).
2. Ensure **Vercel Queues** is enabled on your Vercel team/project.
3. Deploy the `main` branch.
4. Confirm Vercel registers:
   - The 5 queue consumer functions under `/api/queues/*`
   - The Cron job `/api/cron/reconcile` (`0 3 * * *`)

---

## Step 4: Configure GitHub App Webhook & OAuth URLs

1. Open your GitHub App settings (`https://github.com/settings/apps/<your-slug>`):
   - **Webhook URL**: `https://your-domain.vercel.app/api/webhooks/github`
   - **Webhook Secret**: Must match `GITHUB_WEBHOOK_SECRET`
   - **Subscribed Events**: `pull_request`, `pull_request_review`, `push`, `check_run`, `check_suite`, `status`, `workflow_run`, `installation`, `installation_repositories`, `repository`
2. If using GitHub OAuth (`AUTH_GITHUB_ID`):
   - **Authorization callback URL**: `https://your-domain.vercel.app/api/auth/callback/github`

---

## Step 5: Post-Deployment Verification Checklist

After deployment succeeds on Vercel, verify each item in order:

1. **Health Endpoint**: Open `GET https://your-domain.vercel.app/api/health` and confirm:
   - `database.connected === true`
   - `serverless.jobProcessor === "vercel"`
   - `serverless.cronSecretConfigured === true`
2. **Admin Login & Integrations Check**:
   - Sign in at `/login`, open **Integrations** (`/integrations`), and click **Run Full Health Check**.
   - Verify MongoDB, GitHub App, Webhook HMAC, Gemini AI, SMTP/HTTPS Email, and Serverless Queues report `CONNECTED`.
3. **Cron Authentication Check**:
   - Confirm `curl -i https://your-domain.vercel.app/api/cron/reconcile` returns `401 Unauthorized`.
   - Confirm `curl -i -H "Authorization: Bearer $CRON_SECRET" https://your-domain.vercel.app/api/cron/reconcile` returns `200 OK` with a reconciliation summary.
4. **Offline End-to-End Pull Request Test**:
   - Shut down any local dev server and local worker completely.
   - Open or push to a Pull Request on an authorized repository.
   - Verify in GitHub App → Advanced → Recent Deliveries that `POST /api/webhooks/github` returned `202 Accepted` promptly (< 2s).
   - Verify in **Dashboard → Jobs** (`/jobs`) that `WEBHOOK_PROCESSING` → `PULL_REQUEST_ANALYSIS` → `CONFLICT_DETECTION` / `AI_CODE_REVIEW` / `POLICY_EVALUATION` completed via Vercel Queues.
   - Verify the single updateable Kaishi bot summary comment and `Kaishi AI DevOps / PR Validation` Check Run appear on the GitHub Pull Request.

