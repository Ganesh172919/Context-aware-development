# ContextOS Cloud Worker — background scheduler/queue processor (calls internal Cloud web endpoints)

FROM node:20-alpine AS deps
WORKDIR /app
COPY cloud/apps/worker/package.json cloud/apps/worker/package-lock.json ./
RUN npm ci --production=false

FROM node:20-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY cloud/apps/worker ./
RUN npm run build
RUN npm prune --omit=dev

FROM node:20-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production
ENV HEALTH_PORT=3001

RUN addgroup -g 1001 -S contextos && adduser -S contextos -u 1001

COPY --from=builder --chown=contextos:contextos /app/dist ./dist
COPY --from=builder --chown=contextos:contextos /app/node_modules ./node_modules
COPY --from=builder --chown=contextos:contextos /app/package.json ./package.json

USER contextos

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD node -e "fetch('http://localhost:3001/ready').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

EXPOSE 3001

CMD ["node", "dist/worker.js"]

