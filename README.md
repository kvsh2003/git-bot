# Kaishi AI DevOps

**Enterprise GitHub Pull Request Automation, Deterministic Conflict Detection, Gemini AI Code Review, and Policy-Enforced Safe Merging Platform** — owned by **Kaishi Innovations**.

## Key Capabilities

- **Centralized GitHub App Bot**: Connects personal accounts and GitHub organizations using short-lived installation access tokens (`@octokit/app` + `@octokit/rest`) with automatic existing & newly created repository synchronization and periodic reconciliation.
- **HMAC-Verified Durable Webhook Pipeline**: Public `POST /api/webhooks/github` validates raw body `X-Hub-Signature-256` in constant time, deduplicates deliveries by `X-GitHub-Delivery`, persists events durably to MongoDB, and dispatches asynchronous jobs without running heavy AI or Git tasks inside HTTP handlers.
- **Deterministic Serverless Conflict Detection**: Evaluates GitHub REST & GraphQL mergeability (`CLEAN`, `DIRTY`, `BEHIND`, `DRAFT`, `UNSTABLE`, `BLOCKED`, `UNKNOWN`) with delayed retries for unknown states — zero dependency on a local `git` executable in Vercel Functions. Never fabricates conflicting filenames.
- **Google Gemini AI Code Review (`@google/genai`)**: Configurable primary & fallback models, secret redaction, sensitive file exclusion, private repository admin approval gate, prompt-injection isolation, Zod-validated structured JSON output, diff line verification, commit-SHA caching, daily token budgets, and cost estimation.
- **Deterministic Security Scanner**: Separates deterministic secret & static security findings (merge-blocking) from advisory AI suggestions.
- **Safe Policy-Enforced Merge Engine**: Four automation modes (defaulting to `MONITORING_ONLY`), explicit admin auto-merge approval, fresh GitHub re-verification + strict `head_sha` matching, native GitHub auto-merge/merge-queue support, and a global Emergency Kill Switch.
- **Verified Developer Email Notifications**: Async queued Nodemailer SMTP alerts (with optional HTTPS email-provider fallback) using responsive HTML templates (omitting confidential code) sent only to verified developer emails with deduplication.
- **Zero-Cost Serverless Architecture (Vercel Hobby + GitHub Actions + MongoDB Atlas Free Tier)**: Persists webhooks and jobs durably in MongoDB and dispatches finite bounded GitHub Actions worker runs (`npm run worker:once`, `npm run worker:recover`) with burst coalescing, configurable hard free-tier limits, hourly scheduled recovery, and a Dashboard **Free Tier Usage** monitor — **zero Railway, VPS, Docker, Redis, BullMQ, or paid worker hosting required**.
- **Enterprise Dashboard & RBAC**: Auth.js v5 (invite-only GitHub OAuth + Staff Credentials), 5-tier RBAC (`SUPER_ADMIN`, `ADMIN`, `DEVOPS_MANAGER`, `DEVELOPER`, `VIEWER`), tenant isolation, light/dark modes, `Cmd+K` global search, and Recharts analytics.

---

## Onboarding Checklist

- [ ] Copy `.env.example` to `.env` and fill in `MONGODB_URI` and `AUTH_SECRET` (`openssl rand -base64 32`).
- [ ] Start MongoDB locally (or configure MongoDB Atlas — see [docs/mongodb-setup.md](docs/mongodb-setup.md)).
- [ ] Run `npm install` (npm exclusively; `package-lock.json` committed).
- [ ] Initialize the first Super Admin via `npm run setup:admin` or `/setup` in the browser.
- [ ] Create a GitHub OAuth App (for staff sign-in) and a separate GitHub App (for bot automation) — see [docs/github-app-setup.md](docs/github-app-setup.md).
- [ ] Configure `GEMINI_API_KEY` and model names — see [docs/gemini-setup.md](docs/gemini-setup.md).
- [ ] Configure SMTP credentials — see [docs/smtp-setup.md](docs/smtp-setup.md).
- [ ] Run `npm run verify:integrations` to verify connectivity truthfully.
- [ ] Start the Next.js web application (`npm run dev`) AND the background worker (`npm run dev:worker`).
- [ ] Install the GitHub App on your organization/account, sync repositories in **Organizations**, approve private repo AI policies where required, and configure repository automation modes & branch protection rules.

---

## Quick Start (Local Development)

```bash
# 1. Install dependencies (npm exclusively)
npm install

# 2. Configure environment
cp .env.example .env
# Edit .env with your MONGODB_URI, AUTH_SECRET, GitHub App, Gemini, and SMTP values

# 3. Create initial Super Admin (no default credentials exist)
npm run setup:admin

# 4. (Optional, development only) Seed demo data explicitly
ALLOW_DEV_SEED=true npm run seed

# 5. Start Next.js web app (Terminal 1)
npm run dev

# 6. Start durable MongoDB background worker (Terminal 2)
npm run dev:worker
```

## Available npm Commands

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start Next.js development server (`http://localhost:3000`) |
| `npm run worker:once` | Run bounded finite MongoDB job batch (used by GitHub Actions automation worker) |
| `npm run worker:recover` | Run reconciliation + bounded job recovery batch (used by hourly GitHub Actions recovery worker) |
| `npm run dev:worker` | Optional local development worker (`JOB_PROCESSOR=mongo_worker`) — not required on Vercel |
| `npm run build` | Build Next.js production app for Vercel (`next build`) |
| `npm run start` | Run compiled Next.js production server |
| `npm run lint` | Run ESLint across the codebase |
| `npm run typecheck` | Run strict TypeScript check (`tsc --noEmit`) |
| `npm run test` | Run Vitest unit & integration test suite |
| `npm run test:coverage` | Run Vitest with V8 coverage report |
| `npm run test:e2e` | Run Playwright end-to-end tests |
| `npm run setup:admin` | Interactive / env-driven secure first Super Admin initialization |
| `npm run seed` | Explicit dev-only demo seed (requires `ALLOW_DEV_SEED=true`) |
| `npm run verify:integrations` | Live verification of MongoDB, GitHub App, Gemini AI, and SMTP |

## Documentation

- [Zero-Cost Serverless Deployment Guide (Vercel Hobby + GitHub Actions)](docs/zero-cost-deployment.md) *(Note: GitHub Actions Secrets use `BOT_APP_ID`, `BOT_APP_SLUG`, `BOT_APP_PRIVATE_KEY`, and optional `BOT_WEBHOOK_SECRET` mapped to `GITHUB_APP_*`; Vercel & local `.env` keep `GITHUB_APP_*` unchanged)*
- [Vercel Pro & Queues Deployment Guide](docs/vercel-deployment.md)
- [Architecture Overview](docs/architecture.md)
- [GitHub App & OAuth Setup](docs/github-app-setup.md)
- [Google Gemini AI Setup](docs/gemini-setup.md)
- [MongoDB Local, Atlas & Backup Guide](docs/mongodb-setup.md)
- [SMTP Email Configuration](docs/smtp-setup.md)
- [REST API Reference](docs/api-reference.md)
- [Security Architecture & Emergency Shutdown](docs/security.md)
- [Production Deployment & Troubleshooting](docs/deployment.md)
