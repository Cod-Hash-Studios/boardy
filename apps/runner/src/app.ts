import { join } from "node:path";
import { Kept } from "@app/agents/kept";
import { killPrograms } from "@app/agents/program";
import { PERSON_KEY, runnerSignInSchema, runnerTurnSchema } from "@app/agents/runner";
import { hostedCodeSchema } from "@app/types/modules/hosted/inputs";
import { HOSTED_LIMITS } from "@app/types/modules/hosted/limits";
import { sameToken } from "@app/utils/metrics";
import { MINUTE, SECOND } from "@app/utils/time";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { stream } from "hono/streaming";
import { z } from "zod";
import { People } from "./people";
import { type Resolve, resolveName } from "./public-pages";
import { SignIns } from "./sign-in";
import { Turns } from "./turns";

export interface RunnerOptions {
  /** What the API opens every door with. */
  readonly token: string;
  /** The folder that holds everyone's, on a disk of its own. */
  readonly data: string;
  /** Claude Code, as published (`./pinned.ts`). */
  readonly program: string;
  readonly turnsAtOnce: number;
  readonly turnsEach?: number;
  readonly turnMs?: number;
  readonly signInMs?: number;
  readonly addressMs?: number;
  readonly resolve?: Resolve;
}

const NOTHING = { error: "Nothing here" };

/** The service the API alone calls (docs/features/hosted/): each door names a person, and serves them alone. */
export function createRunner(options: RunnerOptions) {
  const people = new People(options.data, options.program);
  const signIns = new SignIns(people, {
    lasts: options.signInMs ?? HOSTED_LIMITS.signInMinutes * MINUTE,
    address: options.addressMs ?? 20 * SECOND,
  });
  const kept = new Kept(join(options.data, "held"), z.string());
  const turns = new Turns(
    people,
    kept,
    {
      atOnce: options.turnsAtOnce,
      each: options.turnsEach ?? 3,
      waiting: 50,
      lasts: options.turnMs ?? 30 * MINUTE,
    },
    options.resolve ?? resolveName,
  );
  const app = new Hono();

  app.get("/health", (c) => c.json({ status: "ok" }));
  app.use("*", async (c, next) => {
    const given = c.req.header("authorization") ?? "";
    if (!given.startsWith("Bearer ") || !sameToken(given.slice(7), options.token))
      return c.json({ error: "Not the API" }, 401);
    return next();
  });
  app.use("*", bodyLimit({ maxSize: 64 * 1024 }));
  app.use("/people/:person/*", async (c, next) => {
    if (!PERSON_KEY.test(c.req.param("person"))) return c.json(NOTHING, 404);
    return next();
  });

  const personOf = (c: Context) => c.req.param("person") ?? "";
  /** `null` for a body of another form, of which nothing is ever repeated. */
  const bodyOf = async <T>(c: Context, schema: z.ZodType<T>): Promise<T | null> =>
    schema.safeParse(await c.req.json().catch(() => null)).data ?? null;
  const refused = (c: Context) => c.json({ error: "Not the form asked" }, 400);

  app.get("/people/:person", async (c) => c.json(await people.status(personOf(c))));

  app.delete("/people/:person", async (c) => {
    const person = personOf(c);
    await Promise.all([signIns.end(person), turns.forget(person)]);
    await people.erase(person);
    return c.body(null, 204);
  });

  app.post("/people/:person/sign-in", async (c) => {
    const body = await bodyOf(c, runnerSignInSchema);
    if (!body) return refused(c);
    const address = await signIns.begin(personOf(c), body.way);
    return address ? c.json({ address }) : c.json({ error: "No address came" }, 503);
  });

  app.post("/people/:person/sign-in/code", async (c) => {
    const body = await bodyOf(c, hostedCodeSchema);
    return body ? c.json(await signIns.code(personOf(c), body.code)) : refused(c);
  });

  app.post("/people/:person/boards/:board/run", async (c) => {
    const turn = await bodyOf(c, runnerTurnSchema);
    if (turn?.boardId !== c.req.param("board") || !turn) return refused(c);
    const answer = await turns.begin(personOf(c), turn);
    return answer ? c.json(answer) : c.json({ error: "Too many turns" }, 429);
  });

  app.delete("/people/:person/boards/:board/run", (c) => {
    turns.stop(personOf(c), c.req.param("board"));
    return c.body(null, 204);
  });

  app.get("/people/:person/boards/:board/run", (c) => {
    c.header("content-type", "application/x-ndjson");
    return stream(c, async (out) => {
      const left = new AbortController();
      out.onAbort(() => left.abort());
      for await (const event of turns.follow(personOf(c), c.req.param("board"), left.signal))
        await out.write(`${JSON.stringify(event)}\n`);
    });
  });

  app.notFound((c) => c.json(NOTHING, 404));
  // Its message may hold what was sent: the kind of the fault alone is said.
  app.onError((_error, c) => c.json({ error: "The runner failed" }, 500));

  return {
    app,
    /** Whether one person's program is kept from another's folder, tried for real. */
    isWalled: () => people.isWalled(),
    sweep: async () => {
      await Promise.all([people.sweep(), kept.sweep()]);
    },
    processes: () => turns.processes,
    stop: async () => {
      killPrograms();
      await signIns.endAll();
      await kept.settled();
    },
  };
}
