# ContextOS Cloud Web — Next.js control plane (Supabase + Stripe + runner orchestration)

FROM node:20-alpine AS deps
WORKDIR /app
COPY cloud/apps/web/package.json cloud/apps/web/package-lock.json ./cloud/apps/web/
RUN cd cloud/apps/web && npm ci --production=false

FROM node:20-alpine AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/cloud/apps/web/node_modules ./cloud/apps/web/node_modules
COPY cloud/apps/web ./cloud/apps/web
WORKDIR /app/cloud/apps/web
RUN npm run build
RUN npm prune --omit=dev

FROM node:20-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000

RUN addgroup -g 1001 -S contextos && adduser -S contextos -u 1001

COPY --from=builder --chown=contextos:contextos /app/cloud/apps/web ./

USER contextos

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD node -e "fetch('http://localhost:3000/api/health?check=ready').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

EXPOSE 3000

CMD ["npm", "run", "start"]

