# Self-hosting

Boardy is three services from two images, a PostgreSQL and an S3-compatible
object store.

| Service | Image | Command | Port | Health |
|---|---|---|---|---|
| `web` | `apps/web/Dockerfile`, built with `NEXT_PUBLIC_APP_URL` as a build argument | the image's | 3000 | `/api/health` |
| `api` | `apps/api/Dockerfile` | the image's: it applies the pending migrations, then serves | 3001 | `/health/live`, liveness; `/health`, readiness |
| `worker` | the API's image | `tini -s -- bun dist/jobs/start.js` | 3001 | `/health/live`, liveness; `/health/jobs`, a job overdue |

Both images are built from the repository's root:

```bash
docker build -f apps/api/Dockerfile -t boardy-api .
docker build -f apps/web/Dockerfile -t boardy-web \
  --build-arg NEXT_PUBLIC_APP_URL=https://boards.example.com .
```

## What faces the internet

- **The web app**, on your domain. The browser reaches the API through it, so
  the API and the worker stay on a private network.
- **The screens**, on a host of their own (`screens.example.com`), routed to the
  API. A screen is a page someone's agent wrote: this second origin is what
  keeps its scripts away from the session. It has to be another host than the
  app's, over https.
- **The object store's endpoint**, over https: browsers send and read images
  there through signed addresses. The bucket itself stays private.

## The variables

[`.env.example`](../.env.example) lists each one, its default and what it does.
In production these are required:

| Variable | On | Value |
|---|---|---|
| `NODE_ENV` | all | `production` |
| `NEXT_PUBLIC_APP_URL` | `web`, at build | `https://boards.example.com` |
| `API_URL` | `web` | the API's private address |
| `BETTER_AUTH_URL` | `api`, `worker` | `https://boards.example.com`, the web app's address |
| `BETTER_AUTH_SECRET` | `api`, `worker` | `openssl rand -base64 64` |
| `DATABASE_URL` | `api`, `worker` | a login role that owns nothing |
| `DATABASE_MIGRATION_URL` | `api`, `worker` | the role that owns the schema |
| `SCREENS_ORIGIN` | `api`, `worker` | `https://screens.example.com` |
| `SCREENS_SIGNING_SECRET` | `api`, `worker` | `openssl rand -base64 48` |
| `STORAGE_ENDPOINT`, `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY` | `api`, `worker` | the store |
| `RESEND_API_KEY`, `EMAIL_FROM` | `api`, `worker` | sign-in codes leave by email |
| `NOTIFICATIONS_UNSUBSCRIBE_SECRET` | `api`, `worker` | `openssl rand -base64 64` |
| `ADMIN_EMAILS` | `api` | who may open the operator's area; an organization one of them owns has no bound |
| `BOUNDS_PHONE` | `api` | optional: the number to call once an organization is full, `+41 …` |

Google and GitHub sign-in, the error tracker, the analytics and push are
optional: unset, each is off.

## Checklist

- [ ] The two database roles: `create role boardy_app login password '…'` for
      `DATABASE_URL`. The migrator grants it the rows it needs after each run,
      and production refuses to start on a role that owns the schema.
- [ ] `DATABASE_URL` reaches PostgreSQL directly, never through a pooler in
      transaction mode: the live updates `LISTEN` on it.
- [ ] `DATABASE_SSL` fits your provider: `verify-full`, with `DATABASE_CA_CERT`
      for a private authority; `require` on a private network only.
- [ ] About 768 MB for the web app, 512 MB for the API and 1.5 GB for the
      worker, which draws the screens in headless Chromium.
- [ ] The worker's container may create a user namespace, which Chromium's
      sandbox needs (Playwright's seccomp profile, beside Docker's default).
      Never `--no-sandbox`: it runs pages other people wrote.
- [ ] Stop graces that outlast what is in flight: 55 s for the web app, 40 s for
      the API, 35 s for the worker.
- [ ] The proxy in front appends the address it saw to `x-forwarded-for`. Behind
      Cloudflare, set `TRUSTED_PROXIES=cloudflare` on the API, and never
      otherwise.
- [ ] The bucket deletes what lies under `uploads/` after a day, a lifecycle rule
      on that prefix.
- [ ] Backups of the database and of the bucket, restored once to prove them.
- [ ] The legal pages say who you are: `apps/web/src/legal/facts.ts` and
      `apps/web/src/legal/terms.ts` hold a draft, yours to complete, then
      `ships: true`.
- [ ] The AGPL: if you change Boardy and let others use it over a network, offer
      them your changes' source.
