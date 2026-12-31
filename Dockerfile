# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS builder

WORKDIR /app

COPY web/ ./web/
RUN --mount=type=cache,target=/root/.npm npm ci --prefix web && npm run build --prefix web

FROM node:22-bookworm-slim AS runner

WORKDIR /app

ENV NODE_ENV=production \
  PORT=8787 \
  CI=1 \
  WRANGLER_SEND_METRICS=false

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# Use the same workerd and compatibility flags as the Worker tests. The
# root postinstall would install both subprojects again in the runner.
COPY package.json package-lock.json wrangler.jsonc ./
COPY server/ ./server/
COPY --chmod=755 docker/entrypoint.sh /entrypoint.sh
COPY --from=builder /app/server/public ./server/public
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts --include=dev \
  && npm ci --prefix server --omit=dev \
  && mkdir -p /app/.wrangler
ENV PATH="/app/node_modules/.bin:$PATH"

VOLUME ["/app/.wrangler"]

EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8787) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["/entrypoint.sh"]
