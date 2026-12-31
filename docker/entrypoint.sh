#!/bin/sh
set -e

cd /app

mkdir -p /app/.wrangler

# Write .dev.vars from container environment (wrangler dev does not read all env vars directly).
{
  [ -n "${ACCESS_TEAM_DOMAIN:-}" ] && printf 'ACCESS_TEAM_DOMAIN=%s\n' "$ACCESS_TEAM_DOMAIN"
  [ -n "${ACCESS_AUD:-}" ] && printf 'ACCESS_AUD=%s\n' "$ACCESS_AUD"
  if [ -n "${TERNSSH_APPROVER_SHA256:-}" ]; then
    if ! node -e 'process.exit(/^[0-9a-f]{64}$/.test(process.env.TERNSSH_APPROVER_SHA256) ? 0 : 1)'; then
      echo "Invalid TERNSSH_APPROVER_SHA256" >&2
      exit 1
    fi
    printf 'TERNSSH_APPROVER_SHA256=%s\n' "$TERNSSH_APPROVER_SHA256"
  fi
} > /app/.dev.vars

echo "Applying D1 migrations (local)..."
wrangler d1 migrations apply ternssh --local --config wrangler.jsonc

echo "Starting ternssh on 0.0.0.0:${PORT:-8787}..."
exec wrangler dev \
  --config wrangler.jsonc \
  --ip 0.0.0.0 \
  --port "${PORT:-8787}" \
  --local
