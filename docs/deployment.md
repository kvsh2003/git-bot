# Production Deployment & Troubleshooting Guide

## Deployment Models

### 1. Zero-Cost Serverless Deployment (Vercel Hobby + GitHub Actions + MongoDB Atlas M0)

Kaishi AI DevOps deploys at **$0/month** for personal/non-commercial workloads using **Vercel Hobby** (Next.js App Router + daily Cron), **GitHub Actions** (central finite batch worker via `repository_dispatch` + hourly recovery), **MongoDB Atlas Free Tier**, **Gemini Free Tier**, and **Gmail SMTP** — with zero Railway, VPS, Docker, Redis, BullMQ, or paid worker hosting.

See the complete step-by-step guide in [docs/zero-cost-deployment.md](./zero-cost-deployment.md).

Key highlights:
- `JOB_PROCESSOR=github-actions` persists jobs in MongoDB and triggers `.github/workflows/automation-worker.yml` on `CENTRAL_WORKER_REPOSITORY` with 15s burst coalescing and hard free-tier daily/monthly limits (`FREE_TIER_MODE=true`).
- Because GitHub Actions forbids custom secret names starting with `GITHUB_`, store the GitHub App secrets in GitHub Actions as `BOT_APP_ID`, `BOT_APP_SLUG`, `BOT_APP_PRIVATE_KEY` (and optional `BOT_WEBHOOK_SECRET` only where required); the trusted worker workflows map them to `GITHUB_APP_*` while Vercel Environment Variables and local `.env` keep `GITHUB_APP_*` unchanged.
- Finite worker commands (`npm run worker:once` and `npm run worker:recover`) process up to `MAX_JOBS_PER_RUN` jobs within `MAX_WORKER_RUNTIME_SECONDS` and exit cleanly without building the frontend.
- Conflict detection uses GitHub REST + GraphQL APIs as primary, plus safe isolated Git simulation inside trusted GitHub Actions runners (never on Vercel serverless functions and never executing customer code/hooks).
- Preview deployments (`VERCEL_ENV=preview`) automatically block production automation unless `ALLOW_PREVIEW_AUTOMATION=true`.

### 2. Commercial / Production SaaS Deployment (Vercel Pro)

For commercial or high-volume production SaaS use, deploy on **Vercel Pro** (required by Vercel's Terms of Service for commercial apps) with either GitHub Actions workers or optional Vercel Queues (`JOB_PROCESSOR=vercel`). See [docs/vercel-deployment.md](./vercel-deployment.md).

### 3. Optional Local Development Mode

For local development without dispatching GitHub Actions, run `npm run worker:once` manually or set `JOB_PROCESSOR=mongo_worker` and run `npm run dev:worker`.

## Troubleshooting

| Symptom | Resolution |
| :--- | :--- |
| `401 Invalid webhook HMAC-SHA256 signature` | Verify `GITHUB_WEBHOOK_SECRET` matches the GitHub App webhook secret exactly and that no proxy mutates the raw request body. |
| Outbox backlog growing on `/jobs` | Confirm Vercel Queues is enabled on the Vercel project, `JOB_PROCESSOR=vercel` is set, and click **Republish Outbox** or trigger `/api/cron/reconcile`. |
| `401 Unauthorized` on `/api/cron/reconcile` | Set `CRON_SECRET` (16+ random chars) in Vercel Environment Variables; Vercel automatically sends `Authorization: Bearer <CRON_SECRET>`. |
| Preview deployment ignoring webhooks | Expected safety behavior: `ALLOW_PREVIEW_AUTOMATION=false` prevents preview branches from mutating production GitHub PRs. |
| Private repo AI reviews show `DISABLED` | Approve the AI Data-Processing Policy on the Organization or Repository page and ensure `AI_REVIEW_ENABLED=true`. |
| Automatic merge blocked even though CI passed | Verify repository mode is `AUTOMATIC_MERGE`, admin approval checkbox is checked on the policy rule, `AUTO_MERGE_ENABLED=true`, `AUTOMATION_KILL_SWITCH=false`, and human approvals + conflict checks are satisfied. |
| Developer emails marked `UNAVAILABLE` | Add and verify the developer's email address in **Developers** (`/developers`), and configure SMTP or `EMAIL_HTTP_PROVIDER_URL` + `EMAIL_HTTP_PROVIDER_API_KEY`. |

