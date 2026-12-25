import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { expectOk, type Session, signIn } from "@app/tooling/accounts";
import type { BoardOutlineDTO } from "@app/types/modules/screens/dto";
import { expect } from "expect";
import { SecretStore } from "../../src/secret.ts";
import { ACCESS_ENDED, REVOKED, relier, type Sync } from "../../src/sync.ts";
import { until } from "../helpers/until.ts";

/**
 * The folder against the real stack (`bun run test:stack`): a preview seeded with the demo world,
 * its web origin in `BOARDY_STACK` and its sign-in code in `BOARDY_STACK_OTP`
 * (`scripts/preview.ts`). A link made through the API, `relier` on a demo board, ten screens
 * written and seen in the outline, one changed by another writer and pulled, the link revoked.
 */

const ORIGIN = process.env.BOARDY_STACK ?? "http://localhost:4430";
const OTP = process.env.BOARDY_STACK_OTP ?? "123456";
const OWNER = "owner@example.com";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

interface Made {
  id: string;
  secret: string;
}

let owner: Session;
let board: string;
let made: Made[] = [];

async function data<T>(pending: Promise<Response>): Promise<T> {
  return ((await (await expectOk(pending)).json()) as { data: T }).data;
}

async function makeLink(name: string): Promise<Made> {
  const link = await data<Made>(
    owner.send(
      "POST",
      "/api/v1/agent-links",
      { kind: "folder", name, scope: [{ kind: "board", id: board }] },
      { "idempotency-key": randomUUID() },
    ),
  );
  made.push(link);
  return link;
}

before(async () => {
  owner = await signIn(ORIGIN, OWNER, OTP);
  const projects = await data<{ id: string; name: string }[]>(
    owner.send("GET", "/api/v1/projects"),
  );
  const project = projects.find((one) => one.name !== "Pomelo") ?? projects[0];
  if (!project) throw new Error("The demo world holds no project");
  const boards = await data<{ id: string }[]>(
    owner.send("GET", `/api/v1/projects/${project.id}/boards`),
  );
  const first = boards[0];
  if (!first) throw new Error(`The project ${project.name} holds no board`);
  board = first.id;
});

after(async () => {
  for (const link of made) await owner.send("DELETE", `/api/v1/agent-links/${link.id}`);
  made = [];
});

describe("the synced folder against the stack", () => {
  test("ten screens written, seen in the outline; another's change pulled; the revoke stops it", async () => {
    const root = await mkdtemp(join(tmpdir(), "boardy-stack-"));
    const dir = join(root, "board");
    const store = new SecretStore(join(root, "config", "boardy"));
    const lines: string[] = [];
    const folder = await makeLink(`Stack ${randomUUID().slice(0, 8)}`);
    const sync: Sync = await relier({
      dir,
      origin: ORIGIN,
      board,
      secret: folder.secret,
      store,
      print: (line) => lines.push(line),
    });
    try {
      const run = randomUUID().slice(0, 8);
      const paths = Array.from({ length: 10 }, (_, index) => `stack-${run}-${index}.html`);
      for (const [index, path] of paths.entries())
        await writeFile(join(dir, path), `<main><h1>Écran ${index}</h1></main>`);

      const outline = () =>
        data<BoardOutlineDTO>(owner.send("GET", `/api/v1/boards/${board}/outline`));
      await until(
        async () => {
          const screens = new Map((await outline()).screens.map((s) => [s.path, s.sha256]));
          return paths.every(
            (path, index) => screens.get(path) === sha(`<main><h1>Écran ${index}</h1></main>`),
          );
        },
        "ten screens in the outline",
        30_000,
      );
      const seen = (await outline()).screens.filter((s) => paths.includes(s.path));
      expect(seen).toHaveLength(10);
      expect(seen.every((s) => s.writtenByAgent)).toBe(true);

      // Another writer: a second link of the same person, writing with its bearer alone.
      const other = await makeLink(`Stack autre ${run}`);
      const target = paths[3] ?? "";
      const theirs = "<main><h1>Changé par un autre</h1></main>";
      await expectOk(
        fetch(`${ORIGIN}/api/v1/boards/${board}/screens/${target}`, {
          method: "PUT",
          headers: {
            authorization: `Bearer ${other.secret}`,
            "content-type": "application/json",
            "idempotency-key": randomUUID(),
          },
          body: JSON.stringify({ html: theirs }),
        }),
      );
      await until(
        async () => (await readFile(join(dir, target), "utf8")) === theirs,
        "the other's change pulled",
        15_000,
      );
      expect(await readFile(join(dir, target), "utf8")).toBe(theirs);

      // Revoked: the next write is refused, the CLI stops and forgets the secret.
      await expectOk(owner.send("DELETE", `/api/v1/agent-links/${folder.id}`));
      await writeFile(join(dir, `stack-${run}-after.html`), "<p>après</p>");
      // Whichever hears it first: the write's 401, or the room's next heartbeat.
      const stopped = await sync.done;
      expect([REVOKED, ACCESS_ENDED]).toContain(stopped);
      if (stopped === REVOKED)
        expect(await readFile(store.file, "utf8")).not.toContain(folder.secret);
    } finally {
      await sync.stop();
    }
  });
});
