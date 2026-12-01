# Security Architecture & Emergency Shutdown

## Defense-in-Depth Controls

1. **Authentication & RBAC**:
   - Auth.js v5 with HTTP-only session cookies and 12-hour JWT lifetime.
   - Invite-only registration; no publicly accessible default admin credentials.
   - Five-tier server-side RBAC (`SUPER_ADMIN`, `ADMIN`, `DEVOPS_MANAGER`, `DEVELOPER`, `VIEWER`) enforced inside every API route handler.
   - Strict multi-tenant isolation (`assertOrganizationScope` and `buildTenantQuery`) prevents cross-organization data access.
2. **Webhook & Input Hardening**:
   - Raw request body verification with `crypto.timingSafeEqual` on `X-Hub-Signature-256`.
   - 5 MiB payload ceiling, event allowlist, unique `X-GitHub-Delivery` deduplication, and self-generated Check Run loop prevention.
   - Zod input validation and regex escaping on all API routes to prevent NoSQL injection.
   - Security headers (`CSP`, `X-Frame-Options: DENY`, `HSTS`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`) applied globally in `next.config.ts`.
3. **Secret Protection**:
   - No secret is ever prefixed with `NEXT_PUBLIC_`.
   - Pino structured logging automatically redacts tokens, passwords, private keys, cookies, and signatures.
   - Application-managed secret encryption (`src/lib/security/encryption.ts`) uses versioned AES-256-GCM (`v1:...`) with `ENCRYPTION_MASTER_KEY` stored outside MongoDB.
4. **Untrusted PR Code & AI Isolation**:
   - Isolated conflict merge simulation uses `execFile` argument arrays only, disables Git hooks, submodules, external protocols, and credential helpers, enforces strict timeouts, and deletes temp workspaces in `finally`.
   - Untrusted PR code is never executed inside the application container; the host Docker socket is never mounted.
   - Gemini has zero access to GitHub write APIs, database writes, shell commands, or secret configuration.

## Emergency Shutdown (Kill Switch)

To immediately block all automatic merges across every repository:
1. **Dashboard**: Navigate to **Automation Rules** (`/automation`) and click **Emergency Kill Switch** (Super Admin only).
2. **Environment Override**: Set `AUTOMATION_KILL_SWITCH=true` and restart web & worker containers.
3. **Repository-Level Pause**: Toggle **Pause automation** on any individual repository detail page (`/repositories/[id]`).

