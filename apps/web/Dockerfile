# Build context: repository root (bun workspaces need the root lockfile).

# ── Bun ──────────────────────────────────────────────────────────────────
# Only its binary is used, to install. A stage rather than `COPY --from=` an
# image, so the version sits on a `FROM` line, where the facts test and
# Dependabot read it.
FROM oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS bun

# ── Prune ────────────────────────────────────────────────────────────────
# The web app's part of the monorepo, as the API image prunes its own
# (apps/api/Dockerfile, "Prune"): `turbo prune --docker` writes its
# workspaces' manifests in `json/`, their sources in `full/`, and a
# `bun.lock` of what they need alone, without the API's database, jobs and
# mail packages.
FROM bun AS pruner
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile --ignore-scripts --filter './' \
  && TURBO_TELEMETRY_DISABLED=1 bunx turbo prune @app/web --docker

# ── Build ────────────────────────────────────────────────────────────────
# Next builds on Node, as it does in the end-to-end suite. `next` has a
# node shebang, and `bun run` falls back to Bun itself when no `node` is on
# PATH: on a Bun image, the build would run on another runtime.
FROM node:24.24.0-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS builder
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY --from=pruner /app/out/json/ ./
COPY --from=pruner /app/out/bun.lock ./
# Installed where it builds: a workspace's own node_modules, which the
# install writes when two versions of a package cannot share the root, is
# then where the build resolves it. The development dependencies stay:
# Next's build reads its compiler and its CSS tools.
RUN bun install --frozen-lockfile
# apps/web/tsconfig.json extends it.
COPY tsconfig.json ./
COPY --from=pruner /app/out/full/ ./
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production
# Both are inlined in the client bundle, so they are build arguments. An unset
# `ARG` becomes an empty string here, not an absent variable.
# NEXT_PUBLIC_APP_URL: the public URL of this deployment; `next.config.ts`
# refuses the build when it is empty.
ARG NEXT_PUBLIC_APP_URL
ENV NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL
# The error tracker (src/lib/error-tracker.ts), inlined too: its DSN (unset,
# nothing is sent), the environment its events carry, the share of errors
# sent, and the deployed commit, its release.
ARG NEXT_PUBLIC_SENTRY_DSN
ENV NEXT_PUBLIC_SENTRY_DSN=$NEXT_PUBLIC_SENTRY_DSN
ARG NEXT_PUBLIC_SENTRY_ENVIRONMENT
ENV NEXT_PUBLIC_SENTRY_ENVIRONMENT=$NEXT_PUBLIC_SENTRY_ENVIRONMENT
ARG NEXT_PUBLIC_SENTRY_SAMPLE_RATE
ENV NEXT_PUBLIC_SENTRY_SAMPLE_RATE=$NEXT_PUBLIC_SENTRY_SAMPLE_RATE
ARG NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE
ENV NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE=$NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE
ARG RELEASE
# The product analytics' project key (src/lib/analytics/door.ts), inlined:
# unset, nothing is collected and no consent is asked.
ARG NEXT_PUBLIC_POSTHOG_KEY
ENV NEXT_PUBLIC_POSTHOG_KEY=$NEXT_PUBLIC_POSTHOG_KEY
# The source maps' upload (next.config.ts), read by the build alone. The token
# is a BuildKit secret, `--secret id=SENTRY_AUTH_TOKEN`, so neither a layer,
# the build's metadata nor its cache holds it; the org and project, public,
# are arguments of this stage. Unset, nothing is uploaded.
ARG SENTRY_ORG
ARG SENTRY_PROJECT
RUN --mount=type=secret,id=SENTRY_AUTH_TOKEN,env=SENTRY_AUTH_TOKEN cd apps/web && bun run build

# ── Run ──────────────────────────────────────────────────────────────────
# Next.js standalone output runs on Node.js, the runtime it is tested against.
FROM node:24.24.0-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
# The base image is pinned by digest, so its system packages are those of the
# day it was built: the security updates published since are applied here.
# A host that scans images refuses one holding a critical
# vulnerability that has a fix.
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/*
# The server runs `node` alone: the package managers the base image ships
# would only give a compromised process a way to fetch and run more code, and
# each brings its own advisories to the image's scan.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
    /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*

# The `postbuild` script copies `.next/static` and `public` into the
# standalone folder, so this single COPY is the whole runnable artifact.
# Owned by root, so the user the server runs as can read its code and cannot
# change it. The one directory it writes, the image optimizer's cache, is
# made and handed to it by name.
COPY --from=builder /app/apps/web/.next/standalone ./
RUN mkdir -p apps/web/.next/cache && chown node:node apps/web/.next/cache

# The image's non-root `node` user (uid 1000), so a container escape does not
# yield root.
USER node

EXPOSE 3000
ENV PORT=3000
# Required. Docker sets `HOSTNAME` to the container id, and with anything but
# the wildcard Next's standalone server emits an absolute
# `x-middleware-rewrite`, which turns next-intl's rewrite into a 307 to the same
# URL: every localized path (`/fr/connexion`) loops. `next start` is
# unaffected, so only a container shows it.
ENV HOSTNAME="0.0.0.0"
# How long the server keeps an idle connection, in milliseconds, read by the
# standalone server (`next/dist/build/utils.js`). Node's 5 s default is
# shorter than an edge proxy keeps its upstream connections idle, so the edge
# reuses one the server is closing and answers 502. It must stay above the
# edge's idle timeout ; the variable set on
# the service overrides this default.
ENV KEEP_ALIVE_TIMEOUT=75000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT??3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Runtime env: API_URL (private URL of the API), validated at boot by
# src/instrumentation.ts. NEXT_PUBLIC_APP_URL is a build argument, inlined
# above.
CMD ["node", "apps/web/server.js"]
