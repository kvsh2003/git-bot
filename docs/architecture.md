# System Architecture — Kaishi AI DevOps

## High-Level Topology

Kaishi AI DevOps runs as a single Next.js (App Router + TypeScript) monorepo with two independently deployable runtime processes sharing the same domain modules and MongoDB database:

1. **Web & API Service (`next start`)**:
   - Serves the enterprise dashboard UI (App Router, Tailwind CSS, shadcn/ui, Recharts).
   - Exposes Auth.js authentication (`/api/auth/*`) and tenant-isolated REST Route Handlers (`/api/*`).
   - Receives GitHub webhooks (`POST /api/webhooks/github`), verifies HMAC-SHA256 signatures, persists events durably in `webhook_events`, and enqueues background jobs in `background_jobs`.
2. **Durable Background Worker (`node dist/worker.cjs`)**:
   - Acquires pending jobs atomically using MongoDB `findOneAndUpdate` with distributed lease ownership (`leaseOwner`, `leaseExpiresAt`).
   - Enforces per-PR serialization via `lockKey` (`pr:<repoId>:<prNumber>`) so overlapping webhook events cannot race.
   - Executes PR metadata sync, deterministic conflict analysis (with isolated safe Git workspaces), deterministic secret/static scanning, Gemini AI code review, GitHub Check Run & summary comment publishing, policy evaluation, safe merging, SMTP email notifications, and periodic reconciliation.
   - Recovers expired worker leases automatically and moves exhausted jobs to `DEAD_LETTER`.

## Separation of Concerns

- `src/app/api/*`: Thin HTTP transport handlers (auth, Zod validation, rate-limiting, response formatting).
- `src/modules/*`: Domain engines (`github`, `pull-requests`, `conflict-detection`, `ai-review`, `security-scanner`, `merge-engine`, `email`, `analytics`, `audit`, `auth`).
- `src/models/*`: 19 Mongoose schemas with compound, unique, queue, and TTL indexes.
- `src/lib/*`: Infrastructure adapters (`database`, `github`, `gemini`, `auth`, `security`, `queue`, `logger`, `validation`, `api`).
- `src/workers/*`: Dedicated job handlers orchestrated by `src/workers/index.ts`.

