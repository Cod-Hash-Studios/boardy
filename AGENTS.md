# Boardy, for a coding agent

A board of mockups where each screen is a real HTML page, written by an agent.
Read [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) before a change that crosses
two modules, and the feature's spec in `docs/features/` before you change what
it does: its scenarios carry the codes the tests are named by (`BRD-65`).

## Check your work

```bash
cd apps/api && bun run test tests/integration/client-version.test.ts   # one API test file
cd apps/web && bun test tests/safe-next.test.ts                        # one web test file; the same in packages/*
bun run typecheck
bun run check                                                          # everything, before a pull request
```

The API's tests need the Postgres of `docker compose up -d`.

## Where things are

| Folder | Holds |
|---|---|
| `apps/api/src/modules/<name>/` | One capability: `routes.ts` mounts it, `service.ts` decides, `queries.ts` alone writes SQL, `schema.ts` holds its tables |
| `apps/api/src/mcp/` | The MCP server the agents speak to |
| `apps/web/src/modules/<name>/` | Its screens; `apps/web/src/app/` composes them |
| `packages/types` | The contracts both sides share: every operation is an entry of `API_ROUTES` |
| `packages/data` | How a client reads and writes: component, hook, query, service, `call()` |
| `packages/canvas` | The board's engine. `pixi.js` is imported in `src/render/` only |

## Hold to

- A tenant's rows are read with `scoped(table, grant, …)`, never by a bare
  organization id; another organization's row is a 404.
- A write declares its contract, an idempotency key or a revision, in
  `API_ROUTES`.
- A list pages by cursor, never by offset.
- Copy lives in the message files, every key in French and in English.
- Colours, radii, durations and type come from the tokens of
  `apps/web/src/app/globals.css`, never from a literal.
- A screen is untrusted code: whatever shows one goes through the screens'
  own origin and its sandbox, and believes nothing it says.
