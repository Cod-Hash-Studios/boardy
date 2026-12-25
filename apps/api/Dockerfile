# Build context: repository root (bun workspaces need the root lockfile).

# ── Prune ────────────────────────────────────────────────────────────────
# The lockfile is the whole monorepo's: installed as it is, it brings the web
# app's Next and Playwright, which no file of the API reaches. `turbo prune
# --docker` writes the API's part of it — its workspaces, their manifests in
# `json/`, their sources in `full/`, and a `bun.lock` of what they need
# alone (turbo 2.11 prunes Bun's text lockfile). `bun install --filter` would
# not do: Bun 1.4.3 installs, for a workspace it selects, every optional peer
# the whole lockfile resolved, Next among them through better-auth's peers.
# Turbo is the root's: installed here alone, at the lockfile's version.
FROM oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS pruner
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile --ignore-scripts --filter './' \
  && TURBO_TELEMETRY_DISABLED=1 bunx turbo prune @app/api --docker

# ── Build ────────────────────────────────────────────────────────────────
# `bun build --target bun` bundles the server, its boot wrapper, the migrator,
# the worker, the cleanup job and the review account's script with their
# dependencies into `dist/`, so the runtime image ships no node_modules.
FROM oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS builder
WORKDIR /app
# The manifests alone first: the install is made again only when they or
# the pruned lockfile change. `--production`: `bun build` needs none of the
# development tools, the compiler, the test runner's database.
COPY --from=pruner /app/out/json/ ./
COPY --from=pruner /app/out/bun.lock ./
RUN bun install --frozen-lockfile --production
# apps/api/tsconfig.json extends it, and `bun build` reads it through `extends`:
# without it the bundle would silently drop whatever it sets.
COPY tsconfig.json ./
COPY --from=pruner /app/out/full/ ./
RUN cd apps/api && bun run build

# ── Run ──────────────────────────────────────────────────────────────────
FROM oven/bun:1.4.5-slim@sha256:b780593f3e10918cbdaec3d5a08d52224b9198069a65eb47812085c2ec007643 AS runner
WORKDIR /app
ENV NODE_ENV=production
# The base image is pinned by digest, so its system packages are those of the
# day it was built: the security updates published since are applied here.
# A host that scans images refuses one holding a critical
# vulnerability that has a fix.
# `tini` runs the worker (`tini -s -- bun dist/jobs/start.js`): each browser it closes leaves two dead
# processes to PID 1, which Bun never buries, and past the container's limit none starts.
RUN apt-get update && apt-get upgrade -y \
  && apt-get install -y --no-install-recommends tini && rm -rf /var/lib/apt/lists/*
# Owned by root: the server writes nothing to disk, so the user it runs as
# can read its code and cannot change it.
COPY --from=builder /app/apps/api/dist ./dist
COPY --from=builder /app/apps/api/drizzle ./drizzle
# The screens' font catalogue, which the screens' origin serves (`src/modules/screens/fonts.ts`).
COPY --from=builder /app/apps/api/fonts ./fonts
# Headless Chromium, which draws screens' images, previews and exports (`src/integrations/headless-browser`):
# Playwright's own build, outside the bundle, with the system libraries it needs. It runs in its own
# sandbox, which needs user namespaces: run the image with a seccomp profile that allows them
# (Playwright's, beside Docker's default), or the drawing jobs fail and their images wait.
COPY --from=builder /app/node_modules/playwright-core ./node_modules/playwright-core
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN bun node_modules/playwright-core/cli.js install --with-deps chromium-headless-shell

# The image's non-root `bun` user (uid 1000), so a container escape does not
# yield root.
USER bun

EXPOSE 3001
ENV PORT=3001

# Liveness, `/health/live`: an orchestrator restarts on this probe, so it must
# report whether the process answers. `/health` checks the database, and
# pointed here it would restart every replica during a database incident.
# The worker, started from this image with
# `tini -s -- bun dist/jobs/start.js`, serves the same two paths on `PORT`, so this
# probe holds for it too.
# The API answers only once its migrations ran, and one statement may take up to
# MIGRATION_STATEMENT_TIMEOUT_MS (2 min), so the start period covers it: a slow
# migration fails on its own timeout, never killed by this probe midway.
HEALTHCHECK --interval=30s --timeout=5s --start-period=180s --retries=3 \
  CMD bun -e "fetch('http://127.0.0.1:'+(process.env.PORT??3001)+'/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Pending migrations, the job queue's schema included, are applied before the
# server starts, by every replica, in one Bun
# process that is PID 1 throughout and stops on SIGTERM (`src/start.ts`). The
# worker, the same image's second command, never migrates and waits for both
# before it runs a job.
CMD ["bun", "dist/start.js"]
