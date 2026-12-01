# Multi-stage production Dockerfile for Kaishi AI DevOps (Web + Worker)
FROM node:22-alpine AS base
WORKDIR /app
RUN apk add --no-cache git ca-certificates

FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# Production Web Runtime
FROM base AS web
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

RUN addgroup --system --gid 1001 kaishi && adduser --system --uid 1001 kaishi

COPY --from=builder /app/public ./public
COPY --from=builder --chown=kaishi:kaishi /app/.next/standalone ./
COPY --from=builder --chown=kaishi:kaishi /app/.next/static ./.next/static

USER kaishi
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1

CMD ["node", "server.js"]

# Production Background Worker Runtime (separate container from same repo)
FROM base AS worker
WORKDIR /app
ENV NODE_ENV=production

RUN addgroup --system --gid 1001 kaishi && adduser --system --uid 1001 kaishi

COPY --from=deps /app/node_modules ./node_modules
COPY --from=builder --chown=kaishi:kaishi /app/dist/worker.mjs ./dist/worker.mjs
COPY --from=builder /app/package.json ./package.json

USER kaishi
CMD ["node", "dist/worker.mjs"]

