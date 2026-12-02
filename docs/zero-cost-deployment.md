# Zero-Cost Serverless Deployment Guide

Kaishi AI DevOps supports a **$0/month development and non-commercial serverless architecture** that processes Pull Requests automatically even when your laptop is completely switched off — requiring **no Railway, VPS, Docker host, Redis, BullMQ, paid Vercel Queues, paid worker host, or custom domain**.

## Architecture at a Glance

```text
GitHub PR / Push Event
        │
        ▼ (HMAC-SHA256 verified)
Vercel Hobby (Next.js App Router) ──► MongoDB Atlas Free Tier (M0, 512 MB)
  POST /api/webhooks/github              • Saves WebhookEvent (deduplicated)
        │                                • Persists durable PENDING job
        ▼ (coalesced, budget-checked)
GitHub repository_dispatch ("kaishi-process-jobs")
        │  (minimal non-sensitive payload; zero secrets/code)
        ▼
Central Trusted Repository (.github/workflows/automation-worker.yml)
  • Runs `npm run worker:once` (finite batch: MAX_JOBS_PER_RUN=10, MAX_WORKER_RUNTIME_SECONDS=180)
  • Executes ONLY trusted code from central repo default branch
  • Performs GitHub REST/GraphQL + isolated safe Git conflict checks, Gemini Free Tier review,
    bot summary comment, Check Run, safe merge policy evaluation, and Gmail SMTP alerts
  • Exits cleanly when queue empty or budget reached

Scheduled Recovery (Two-Layer Safety Net)
  1. .github/workflows/recovery-worker.yml (hourly `17 * * * *` -> `npm run worker:recover`)
  2. Vercel Hobby daily Cron (`0 3 * * *` -> `GET /api/cron/reconcile` with `CRON_SECRET`)
```

---

## Free-Tier Plan Limitations & Non-Commercial Policy

Free allowances are **finite, never unlimited**, and subject to each provider's terms:

| Provider | Free Tier Allowance | Important Restrictions |
| :--- | :--- | :--- |
| **Vercel Hobby** | $0/mo (Next.js frontend/API, 1x/day Cron) | **Strictly non-commercial** (personal, hobby, evaluation only). Commercial/business/public SaaS requires upgrading to Vercel Pro. |
| **GitHub Actions** | 2,000 free Linux minutes/month on private repos (public repos have generous standard runner allowances) | Concurrency, daily run caps (`MAX_DAILY_WORKER_RUNS=20`), 15s burst coalescing, and monthly budget caps (`GITHUB_ACTIONS_MONTHLY_MINUTES_BUDGET=1800`) stop optional runs before paid overages. |
| **MongoDB Atlas M0** | 512 MB storage, shared RAM | Keep Production and Preview/Dev databases isolated. Monitor actual `dbStats` in **Dashboard → Free Tier Usage**. |
| **Google Gemini Free Tier** | Free API requests & tokens per day/minute | Enforced by `MAX_DAILY_GEMINI_REQUESTS`, `GEMINI_DAILY_TOKEN_LIMIT`, commit-SHA caching, compact diffs, and optional per-workspace BYOK Gemini API keys. |
| **Gmail SMTP (Nodemailer)** | ~500 emails/day (Google account App Password) | Enforced by `MAX_DAILY_EMAILS=100` hard cap, verified developer emails only, and retry deduplication. |

---

## Credentials Matrix: Vercel Environment Variables vs. GitHub Actions Secrets

Never commit secrets to Git and never expose credentials with `NEXT_PUBLIC_`.

### 1. Shared Credentials (Vercel Environment Variables vs. GitHub Actions Secrets)

> **Important GitHub Actions Restriction**: GitHub Actions does **not** allow custom repository secret names starting with `GITHUB_`. In GitHub Actions Secrets, use the `BOT_*` names below — the trusted worker workflows automatically map them to the application's existing `GITHUB_*` environment variables at runtime. Keep Vercel Environment Variables and local `.env` / `.env.local` unchanged as `GITHUB_*`.

| Vercel / Local `.env` Name | GitHub Actions Secret Name | Purpose |
| :--- | :--- | :--- |
| `MONGODB_URI` | `MONGODB_URI` | MongoDB Atlas M0 connection string (use separate DB for Preview!) |
| `ENCRYPTION_MASTER_KEY` | `ENCRYPTION_MASTER_KEY` | 64-char hex AES-256-GCM key (`openssl rand -hex 32`) |
| `GITHUB_APP_ID` | `BOT_APP_ID` | GitHub App numeric ID (mapped to `GITHUB_APP_ID` in worker workflows) |
| `GITHUB_APP_SLUG` | `BOT_APP_SLUG` | GitHub App slug, e.g. `kaishi-ai-devops` (mapped to `GITHUB_APP_SLUG`) |
| `GITHUB_APP_PRIVATE_KEY` | `BOT_APP_PRIVATE_KEY` | Multiline, `\n`-escaped, or base64-encoded PEM (mapped to `GITHUB_APP_PRIVATE_KEY`) |
| `GITHUB_WEBHOOK_SECRET` | `BOT_WEBHOOK_SECRET` *(optional — only if a workflow verifies webhooks)* | HMAC-SHA256 webhook secret (`openssl rand -hex 32`); verified on Vercel (`POST /api/webhooks/github`), not required by `automation-worker.yml` or `recovery-worker.yml` |
| `APP_URL` | `APP_URL` | Stable Vercel production URL (e.g., `https://your-app.vercel.app`) |
| `GEMINI_API_KEY` | `GEMINI_API_KEY` | Google AI Studio Free Tier API key |
| `SMTP_HOST` | `SMTP_HOST` | `smtp.gmail.com` |
| `SMTP_USER` | `SMTP_USER` | Your Gmail address |
| `SMTP_PASSWORD` | `SMTP_PASSWORD` | 16-character Gmail App Password |

### 2. Set in **Vercel Environment Variables ONLY**
| Variable | Value / Notes |
| :--- | :--- |
| `AUTH_SECRET` | `openssl rand -base64 32` |
| `AUTH_URL` | Same as `APP_URL` |
| `AUTH_GITHUB_ID` / `AUTH_GITHUB_SECRET` | Optional GitHub OAuth App for multi-tenant sign-in |
| `SUPER_ADMIN_GITHUB_USER_ID` | Optional immutable numeric GitHub User ID for Super Admin |
| `JOB_PROCESSOR` | `github-actions` |
| `CENTRAL_WORKER_REPOSITORY` | `owner/repo` of this trusted central Kaishi repository |
| `CENTRAL_WORKER_INSTALLATION_ID` | Optional installation ID if GitHub App is installed on central repo |
| `CENTRAL_WORKER_DISPATCH_TOKEN` | Optional fine-grained token scoped **ONLY** to `CENTRAL_WORKER_REPOSITORY` (`Contents: Read & Write`) if the App is not installed on the central repo |
| `CRON_SECRET` | `openssl rand -hex 32` (protects `GET /api/cron/reconcile`) |
| `FREE_TIER_MODE` | `true` |
| `MAX_JOBS_PER_RUN` | `10` |
| `MAX_WORKER_RUNTIME_SECONDS` | `180` |
| `MAX_DAILY_WORKER_RUNS` | `20` |
| `ALLOW_PREVIEW_AUTOMATION` | `false` (prevents Preview deployments from mutating production repos) |
| `AUTO_MERGE_ENABLED` | `false` (keep disabled by default) |

### 3. Set in **GitHub Actions Repository Variables** (non-secret tuning, optional)
`GEMINI_MODEL` (`gemini-2.5-flash`), `GEMINI_FALLBACK_MODEL` (`gemini-2.5-pro`), `GEMINI_DAILY_TOKEN_LIMIT` (`100000`), `MAX_DAILY_GEMINI_REQUESTS` (`200`), `MAX_DAILY_EMAILS` (`100`), `SMTP_PORT` (`465`), `SMTP_SECURE` (`true`), `EMAIL_FROM`, `AI_REVIEW_ENABLED` (`true`), `EMAIL_NOTIFICATIONS_ENABLED` (`true`), `AUTO_MERGE_ENABLED` (`false`), `MAX_JOBS_PER_RUN` (`10`), `MAX_WORKER_RUNTIME_SECONDS` (`180`).

---

## Step-by-Step Zero-Cost Deployment Checklist

- [ ] **1. MongoDB Atlas Free Tier (M0)**: Create a free cluster, configure database user + Network Access (`0.0.0.0/0` for Vercel/GitHub Actions egress), and copy `MONGODB_URI`.
- [ ] **2. Deploy Next.js App on Vercel Hobby**:
  - Import this repository into Vercel (Framework: **Next.js**, Output Directory: **default**, Build Command: `npm run build`).
  - Add all Vercel Environment Variables above (`JOB_PROCESSOR=github-actions`, `CENTRAL_WORKER_REPOSITORY=owner/repo`, `FREE_TIER_MODE=true`, `ALLOW_PREVIEW_AUTOMATION=false`).
  - Deploy and note your stable production URL (`https://<project>.vercel.app`).
- [ ] **3. Configure GitHub App & OAuth URLs**:
  - Set GitHub App **Webhook URL** to `https://<project>.vercel.app/api/webhooks/github` and **Webhook Secret** to `GITHUB_WEBHOOK_SECRET`.
  - Install the GitHub App on your central worker repository (so it can dispatch `repository_dispatch` with minimum permissions) OR set restricted `CENTRAL_WORKER_DISPATCH_TOKEN`.
  - If using GitHub OAuth, set callback URL to `https://<project>.vercel.app/api/auth/callback/github`.
- [ ] **4. Configure GitHub Actions Secrets on Central Repository**:
  - Go to `https://github.com/<owner>/<repo>/settings/secrets/actions` and add the GitHub Actions Secrets from Table 1 using the `BOT_*` names (`BOT_APP_ID`, `BOT_APP_SLUG`, `BOT_APP_PRIVATE_KEY`, and optionally `BOT_WEBHOOK_SECRET` only if needed for verification workflows), plus `MONGODB_URI`, `ENCRYPTION_MASTER_KEY`, `APP_URL`, `GEMINI_API_KEY`, `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD`.
  - Production secrets are consumed **only** by trusted central worker workflows (`repository_dispatch`, `schedule`, `workflow_dispatch`) and are never exposed to `pull_request` workflows.
  - Enable GitHub Actions workflows so `.github/workflows/automation-worker.yml` and `.github/workflows/recovery-worker.yml` are active on the default branch.
- [ ] **5. Verify Integrations & Offline Processing**:
  - Open `https://<project>.vercel.app/api/health` and verify `database.connected === true` and `serverless.jobProcessor === "github-actions"`.
  - Sign in at `/login`, inspect **Dashboard → Free Tier Usage**, and run **Integrations → Run Full Health Check**.
  - Test `workflow_dispatch` on **Kaishi Automation Worker** in GitHub Actions to confirm MongoDB connectivity from the runner.
  - Shut down all local dev servers/terminals, open or push to a PR on an authorized repository, and confirm:
    1. `POST /api/webhooks/github` returns `202 Accepted` promptly.
    2. **Kaishi Automation Worker** launches automatically via `repository_dispatch`, processes the batch, and exits cleanly.
    3. Conflict report, Gemini review, bot comment, Check Run, and verified developer email complete end-to-end.

