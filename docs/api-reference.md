# REST API Reference

All API endpoints return a standardized JSON envelope with an `x-correlation-id` header:

```json
{
  "success": true,
  "data": {},
  "meta": { "page": 1, "limit": 20, "total": 42, "totalPages": 3, "correlationId": "..." }
}
```

## Endpoints

| Method | Path | Permission / Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Public | Database ping, worker heartbeat, queue summary, integration readiness |
| `POST` | `/api/webhooks/github` | HMAC-SHA256 | Public GitHub App webhook receiver (raw body verified) |
| `GET/POST` | `/api/auth/[...nextauth]` | Auth.js | GitHub OAuth & Staff Credentials authentication |
| `GET/POST` | `/api/auth/setup` | Public (0 admins only) | Check/create initial Super Admin |
| `GET/POST` | `/api/organizations` | `organizations:view` / `manage` | List organizations, sync all installations, approve org AI policy |
| `GET` | `/api/repositories` | `repositories:view` | Paginated, tenant-scoped repository list |
| `GET/PATCH` | `/api/repositories/[id]` | `repositories:view` / `manage` | Repository detail & policy/mode/checks update |
| `POST` | `/api/repositories/[id]/sync` | `repositories:sync` | Enqueue repository metadata sync job |
| `GET` | `/api/pull-requests` | `pull_requests:view` | Paginated Pull Requests with search & filters |
| `GET` | `/api/pull-requests/[id]` | `pull_requests:view` | Full PR report (conflicts, AI reviews, checks, security, timeline) |
| `POST` | `/api/pull-requests/[id]/recheck` | `pull_requests:recheck` | Enqueue fresh PR & conflict re-analysis |
| `POST` | `/api/pull-requests/[id]/merge` | `pull_requests:merge` | Execute policy-verified safe merge with strict head SHA |
| `GET` | `/api/conflicts` | `conflicts:view` | Paginated deterministic conflict reports |
| `GET` | `/api/reviews` | `reviews:view` | Paginated Gemini AI reviews & token usage summary |
| `GET/PATCH` | `/api/security` | `security:view` / `remediate` | Deterministic & AI advisory findings + status remediation |
| `GET/POST` | `/api/developers` | `developers:view` / `manage` | Developer profiles & verified email mappings |
| `GET/POST/PATCH` | `/api/automation` | `automation:view` / `manage` / `platform:emergency_stop` | Automation policy rules & Global Emergency Kill Switch |
| `GET` | `/api/notifications` | `notifications:view` | Email notification delivery history |
| `GET` | `/api/integrations` | `settings:view` | Truthful integration status (secrets masked) |
| `POST` | `/api/integrations/{github,gemini,smtp}/test` | `integrations:test` | Live connectivity verification |
| `GET` | `/api/analytics` | `analytics:view` | Dashboard KPIs & time-series aggregations |
| `GET` | `/api/activity` | `pull_requests:view` | Platform activity stream |
| `GET` | `/api/audit-logs` | `audit_logs:view` | Searchable immutable security audit logs |
| `GET/POST` | `/api/jobs` | `jobs:view` / `jobs:manage` | Queue health, job listing, retry, cancel, stale recovery |
| `GET/PATCH/POST` | `/api/settings` | `settings:view` / `manage` / `users:manage` | Global platform settings & invite-only staff creation |

