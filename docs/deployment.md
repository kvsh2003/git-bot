# Production Deployment & Troubleshooting Guide

## Deployment Models

### 1. Docker Compose (Recommended for VPS / Self-Hosted)

`Dockerfile` defines two production targets from one repository (`web` and `worker`), both running as non-root user `kaishi` (UID 1001).

```bash
cp .env.example .env
# Populate production secrets in .env (or inject via Docker secrets / orchestrator)

docker compose build
docker compose up -d
```

- MongoDB is bound exclusively to the private `kaishi_internal` Docker network (`expose: 27017`, not published publicly).
- Configure Nginx, Caddy, or Traefik as an HTTPS reverse proxy in front of `web:3000` with TLS 1.2/1.3 certificates so GitHub can deliver webhooks to `https://your-domain.com/api/webhooks/github`.

### 2. Managed Container Hosting (Cloud Run / ECS / Railway / Fly.io)

Deploy two services from the same container image:
- **Web service**: Dockerfile target `web`, port `3000`, health check `/api/health`.
- **Worker service**: Dockerfile target `worker`, running continuously (`node dist/worker.cjs`) against the same `MONGODB_URI` (MongoDB Atlas recommended).

### 3. Vercel Frontend/API + Separate Durable Worker

You may deploy the Next.js web/API application to Vercel, **provided you run the durable background worker (`npm run build:worker && npm run worker` or the Docker `worker` target) on a continuously running container host**. Short-lived serverless functions cannot host long-running queue pollers or Git merge simulations.

## Troubleshooting

| Symptom | Resolution |
| :--- | :--- |
| `401 Invalid webhook HMAC-SHA256 signature` | Verify `GITHUB_WEBHOOK_SECRET` matches the GitHub App webhook secret exactly and that your reverse proxy does not mutate the raw request body. |
| Worker status shows `UNHEALTHY` on Dashboard | Ensure `npm run worker` (or Docker `worker` container) is running and connected to the same `MONGODB_URI`. |
| Private repo AI reviews show `DISABLED` | Approve the AI Data-Processing Policy on the Organization or Repository page and ensure `AI_REVIEW_ENABLED=true`. |
| Automatic merge blocked even though CI passed | Verify repository mode is `AUTOMATIC_MERGE`, admin approval checkbox is checked on the policy rule, `AUTO_MERGE_ENABLED=true`, `AUTOMATION_KILL_SWITCH=false`, and human approvals + conflict checks are satisfied. |
| Developer emails marked `UNAVAILABLE` | Add and verify the developer's email address in **Developers** (`/developers`). |

