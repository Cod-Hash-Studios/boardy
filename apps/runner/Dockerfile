# Build context: repository root (bun workspaces need the root lockfile).
# The hosted agent's service: the API alone calls it.

# ── Prune ────────────────────────────────────────────────────────────────
# As the API's image does (apps/api/Dockerfile): this app's part of the lockfile alone.
FROM oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS pruner
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile --ignore-scripts --filter './' \
  && TURBO_TELEMETRY_DISABLED=1 bunx turbo prune @app/runner --docker

# ── Build ────────────────────────────────────────────────────────────────
FROM oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS builder
WORKDIR /app
COPY --from=pruner /app/out/json/ ./
COPY --from=pruner /app/out/bun.lock ./
RUN bun install --frozen-lockfile --production
COPY tsconfig.json ./
COPY --from=pruner /app/out/full/ ./
RUN cd apps/runner && bun run build
# Claude Code as Anthropic publishes it, at the version and the sum of `src/pinned.json`, never
# modified. The process checks the sum again before it serves.
RUN bun apps/runner/scripts/fetch-claude.ts /opt/claude/claude

# ── Run ──────────────────────────────────────────────────────────────────
FROM oven/bun:1.4.5-slim@sha256:b780593f3e10918cbdaec3d5a08d52224b9198069a65eb47812085c2ec007643 AS runner
WORKDIR /app
ENV NODE_ENV=production
# `bubblewrap` walls each person's program off; it needs user namespaces, as the worker's browser
# does. `tini` buries what a stopped program leaves. The package lists never reach a layer.
RUN --mount=type=tmpfs,target=/var/lib/apt/lists apt-get update && apt-get upgrade -y \
  && apt-get install -y --no-install-recommends bubblewrap ca-certificates tini \
  && useradd --system --no-create-home --shell /usr/sbin/nologin runner \
  && install -d -o runner -g runner -m 0700 /data
# Owned by root: neither the service nor a program it starts can change them.
COPY --from=builder /app/apps/runner/dist ./dist
COPY --from=builder /opt/claude /opt/claude
# The people's folders, on an encrypted disk of their own.
VOLUME /data

USER runner

EXPOSE 3004
ENV PORT=3004

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD bun -e "fetch('http://127.0.0.1:'+(process.env.PORT??3004)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["tini", "-s", "--", "bun", "dist/index.js"]
