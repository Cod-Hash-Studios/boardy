import { beforeEach, describe, expect, it } from "bun:test";
import type { ApiResponse } from "@app/types";
import type { TakeBackInput } from "@app/types/modules/screens/inputs";
import { and, eq } from "drizzle-orm";
import { screens } from "../../../src/db/schema";
import { grantAccess } from "../../../src/db/tenant";
import { createObjectStore } from "../../../src/integrations/object-storage";
import { fileIdsOf, withIdAt } from "../../../src/modules/screens/ids";
import { storeFile } from "../../../src/modules/screens/service/common";
import { replaceProcessStore } from "../../../src/modules/storage";
import { clearTestUser, signInMember } from "../../helpers/auth-mock";
import { db, resetDb, whileLocked } from "../../helpers/db";
import { insertTestAgentLink } from "../../helpers/factories";
import { sendsJobs } from "../../helpers/jobs";
import { GET, POST, PUT, withAgent, withAuth } from "../../helpers/request";
import { maquettesOf, screenHtml, startScreensStore } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

/** BRD-50: a screen's elements changed by hand on the board, against the file it was served with. */
const app = createTestApp();

// A write enqueues its screen's picture: jobs enqueued in its transaction.
sendsJobs();

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  startScreensStore();
});

type Answer<T> = ApiResponse<T> & { code?: string };

async function written() {
  const { user, org } = await signInMember("owner");
  const world = await maquettesOf(org.id);
  const secret = (await insertTestAgentLink(user.id, org.id, { projects: [world.projectId] }))
    .secret;
  const key = () => withAgent(secret, { headers: { "idempotency-key": crypto.randomUUID() } });
  const put = await PUT(
    app,
    `/api/v1/boards/${world.boardId}/screens/home.html`,
    { html: screenHtml("Accueil") },
    key(),
  );
  expect(put.status).toBe(200);
  const file = async () =>
    (
      await GET<Answer<{ html: string; sha256: string }>>(
        app,
        `/api/v1/boards/${world.boardId}/screens/home.html`,
        withAuth(),
      )
    ).json.data;
  // By hand: the person signed in on the board, no agent's link.
  const edit = (body: unknown) =>
    POST<Answer<{ id: string; undo: TakeBackInput }>>(
      app,
      `/api/v1/boards/${world.boardId}/screens/home.html/edits`,
      body,
      withAuth({ headers: { "idempotency-key": crypto.randomUUID() } }),
    );
  const undo = (body: TakeBackInput) =>
    POST<Answer<{ undo: TakeBackInput }>>(
      app,
      `/api/v1/boards/${world.boardId}/screens/home.html/edits/undo`,
      body,
      withAuth({ headers: { "idempotency-key": crypto.randomUUID() } }),
    );
  return { file, edit, undo, organizationId: org.id };
}

describe("a screen's elements changed by hand (BRD-50)", () => {
  it("sets an element's words against the file read, and refuses one read before another write", async () => {
    const { file, edit } = await written();
    const before = await file();
    // `screenHtml`'s elements: html, head, meta, title, body, then the h1, the sixth (5).
    const changed = await edit({
      sha256: before.sha256,
      edits: [{ kind: "text", at: 5, text: "Bonjour" }],
    });
    expect(changed.status).toBe(200);
    const after = await file();
    expect(after.html).toContain("<h1>Bonjour</h1>");
    expect(after.html).not.toContain("data-cb-at");
    // The same change read against the file before it: refused, nothing overwritten.
    const stale = await edit({
      sha256: before.sha256,
      edits: [{ kind: "text", at: 5, text: "Salut" }],
    });
    expect(stale.status).toBe(412);
    expect(stale.json.code).toBe("REVISION_CHANGED");
    expect((await file()).html).toContain("<h1>Bonjour</h1>");
  });

  it("refuses an element the file does not have, and changes nothing", async () => {
    const { file, edit } = await written();
    const before = await file();
    const astray = await edit({ sha256: before.sha256, edits: [{ kind: "remove", at: 99 }] });
    expect(astray.status).toBe(400);
    expect((await file()).sha256).toBe(before.sha256);
  });
});

describe("a screen's layers (BRD-56)", () => {
  it("locks an element against every other change, and refuses one read before another write", async () => {
    const { file, edit } = await written();
    const before = await file();
    const lock = await edit({
      sha256: before.sha256,
      edits: [{ kind: "lock", at: 5, locked: true }],
    });
    expect(lock.status).toBe(200);
    const locked = await file();
    const typed = await edit({
      sha256: locked.sha256,
      edits: [{ kind: "text", at: 5, text: "Non" }],
    });
    expect([typed.status, typed.json.code]).toEqual([409, "CONFLICT"]);
    const stale = await edit({
      sha256: before.sha256,
      edits: [{ kind: "name", at: 5, name: "Titre" }],
    });
    expect([stale.status, stale.json.code]).toEqual([412, "REVISION_CHANGED"]);
    expect((await file()).sha256).toBe(locked.sha256);
  });
});

describe("a change taken back (BRD-59)", () => {
  it("puts the very file back, makes it again, and never writes over another's change", async () => {
    const { file, edit, undo } = await written();
    const before = await file();
    const changed = await edit({ sha256: before.sha256, edits: [{ kind: "remove", at: 5 }] });
    const after = await file();
    expect(after.html).not.toContain("<h1>");
    const back = await undo(changed.json.data.undo);
    expect(back.status).toBe(200);
    expect((await file()).sha256).toBe(before.sha256);
    const again = await undo(back.json.data.undo);
    expect(again.status).toBe(200);
    expect((await file()).sha256).toBe(after.sha256);
    // Another write since: the undo of the first change is refused, and that write stands.
    await undo(again.json.data.undo);
    await edit({ sha256: before.sha256, edits: [{ kind: "text", at: 5, text: "Ailleurs" }] });
    const late = await undo(changed.json.data.undo);
    expect([late.status, late.json.code]).toEqual([412, "REVISION_CHANGED"]);
    expect((await file()).html).toContain("Ailleurs");
  });

  it("puts back an emoji changed for another, and a removal larger than most requests", async () => {
    const { file, edit, undo } = await written();
    const typed = async (text: string) =>
      edit({ sha256: (await file()).sha256, edits: [{ kind: "text", at: 5, text }] });
    expect((await typed("😀")).status).toBe(200);
    const before = await file();
    const changed = await typed("😁");
    expect(changed.status).toBe(200);
    expect((await undo(changed.json.data.undo)).status).toBe(200);
    expect((await file()).sha256).toBe(before.sha256);

    for (const text of ["é".repeat(10_000), "é".repeat(9_999)])
      for (let i = 0; i < 4; i++) {
        const { sha256 } = await file();
        await edit({
          sha256,
          edits: [{ kind: "add", at: 5, where: "after", element: { what: "text", words: "x" } }],
        });
        const next = await file();
        await edit({ sha256: next.sha256, edits: [{ kind: "text", at: 6, text }] });
      }
    const long = await file();
    const removed = await edit({
      sha256: long.sha256,
      edits: Array.from({ length: 8 }, (_, i) => ({ kind: "remove", at: 6 + i })),
    });
    expect(removed.json.data.undo.text.length).toBeGreaterThan(64 * 1024);
    expect((await undo(removed.json.data.undo)).status).toBe(200);
    expect((await file()).sha256).toBe(long.sha256);
  });

  it("refuses to count in a file that was given an id as the change was written", async () => {
    const { file, edit, undo, organizationId } = await written();
    const before = await file();
    const given = withIdAt(before.html, 5);
    if (!given) throw new Error("no element at 5");
    const stored = await storeFile(
      grantAccess(organizationId, "job-payload"),
      "screens.file",
      new TextEncoder().encode(given.html),
      "text/html",
    );
    // A remark names the title once the change has read the file, before it is written.
    const store = createObjectStore(startScreensStore().config);
    let late = true;
    const put = replaceProcessStore({
      ...store,
      get: async (...args) => {
        const read = await store.get(...args);
        if (late) {
          late = false;
          await db.update(screens).set({
            fileKey: stored.key,
            fileSha256: stored.sha256,
            sizeBytes: stored.bytes,
            fileIds: fileIdsOf(stored.sha256, [given.id], [before.sha256]),
          });
        }
        return read;
      },
    });
    const changed = await edit({
      sha256: before.sha256,
      edits: [{ kind: "name", at: 5, name: "Titre" }],
    });
    put();
    expect(changed.status).toBe(200);
    const now = await file();
    expect(now.html).toContain(given.id);
    const back = await undo(changed.json.data.undo);
    expect([back.status, back.json.code]).toEqual([412, "REVISION_CHANGED"]);
    expect((await file()).sha256).toBe(now.sha256);
  });

  it("takes only what the API answered: no markup of a client's own comes in by it", async () => {
    const { file, edit, undo } = await written();
    const before = await file();
    const changed = await edit({
      sha256: before.sha256,
      edits: [{ kind: "style", at: 5, values: { color: "red" } }],
    });
    const made = { ...changed.json.data.undo, text: "<script>1</script>" };
    expect((await undo(made)).status).toBe(400);
    expect((await file()).html).toContain("color:red");
  });
});

describe("a file written against the one read (`base`)", () => {
  it("a screen, a part and the variables sheet: written on the file read, refused once another wrote it, never overwritten", async () => {
    const { user, org } = await signInMember("owner");
    const { boardId, projectId } = await maquettesOf(org.id);
    const { secret } = await insertTestAgentLink(user.id, org.id, { projects: [projectId] });
    const files = [
      { path: `/api/v1/boards/${boardId}/screens/home.html`, field: "html" },
      { path: `/api/v1/boards/${boardId}/parts/nav.html`, field: "html" },
      { path: `/api/v1/projects/${projectId}/variables`, field: "css" },
    ] as const;
    for (const { path, field } of files) {
      const put = (content: string, base?: string) =>
        PUT<Answer<{ sha256: string }>>(
          app,
          path,
          { [field]: content, base },
          withAgent(secret, { headers: { "idempotency-key": crypto.randomUUID() } }),
        );
      // Nothing is there yet: what was read is gone, so nothing is made in its place.
      expect((await put("<p>0</p>", "0".repeat(64))).status).toBe(412);
      const first = await put("<p>1</p>");
      const second = await put("<p>2</p>", first.json.data.sha256);
      expect(second.status).toBe(200);
      const stale = await put("<p>3</p>", first.json.data.sha256);
      expect([stale.status, stale.json.code]).toEqual([412, "REVISION_CHANGED"]);
      const held = await GET<Answer<Record<string, string>>>(app, path, withAgent(secret));
      expect(held.json.data[field]).toBe("<p>2</p>");
    }
  });
});

describe("an element's id, from one write to the next (docs/decisions/0033)", () => {
  const ID = "k3f9a2";
  const page = (mark = "", words = "Choisir") =>
    screenHtml("Offres", `<section><h2>Solo</h2><button${mark}>${words}</button></section>`);
  const marked = page(` data-cb-id="${ID}"`);

  async function offers() {
    const { user, org } = await signInMember("owner");
    const { boardId, projectId } = await maquettesOf(org.id);
    const { secret } = await insertTestAgentLink(user.id, org.id, { projects: [projectId] });
    const path = `/api/v1/boards/${boardId}/screens/offers.html`;
    const put = (html: string, base?: string, name = "offers.html") =>
      PUT<Answer<{ sha256: string }>>(
        app,
        `/api/v1/boards/${boardId}/screens/${name}`,
        { html, base },
        withAgent(secret, { headers: { "idempotency-key": crypto.randomUUID() } }),
      );
    const held = async () =>
      (await GET<Answer<{ html: string; sha256: string }>>(app, path, withAgent(secret))).json.data;
    const edit = (sha256: string, edits: unknown[]) =>
      POST<Answer<unknown>>(
        app,
        `${path}/edits`,
        { sha256, edits },
        withAuth({ headers: { "idempotency-key": crypto.randomUUID() } }),
      );
    const screenOf = async (name: string) => {
      const [row] = await db
        .select()
        .from(screens)
        .where(and(eq(screens.boardId, boardId), eq(screens.path, name)));
      if (!row) throw new Error(`no ${name}`);
      return row;
    };
    return { put, held, edit, screenOf };
  }
  const shaOf = (html: string) => new Bun.CryptoHasher("sha256").update(html).digest("hex");

  it("a write that drops it has it back, and its own version still names the file", async () => {
    const { put, held, edit } = await offers();
    await put(marked);
    expect((await put(page())).status).toBe(200);
    expect(await held()).toMatchObject({ html: marked, sha256: shaOf(marked) });
    // What was sent and what is stored differ by the id alone: one version, never a conflict.
    const next = await put(page().replace("Solo", "Équipe"), shaOf(page()));
    expect(next.status).toBe(200);
    await put(marked);
    await put(page());
    expect((await edit(shaOf(page()), [{ kind: "text", at: 8, text: "Prendre" }])).status).toBe(
      200,
    );
    expect((await held()).html).toBe(page(` data-cb-id="${ID}"`, "Prendre"));
  });

  it("an id given while a write is under way is never dropped: the write is refused, and passes sent again", async () => {
    for (const base of [undefined, shaOf(page())]) {
      const { put, held, screenOf } = await offers();
      await put(page());
      // The file with its id, as a remark pinned on the button writes it (`elementUnder`).
      await put(marked, undefined, "other.html");
      const other = await screenOf("other.html");
      const changed = page().replace("<h1>", "<p>Nouveau</p><h1>");
      const answer = await whileLocked(
        (tx) => tx`select id from board where id = ${other.boardId} for update`,
        () => put(changed, base),
        {
          waiters: 1,
          meanwhile: (tx) =>
            tx`update screen set file_key = ${other.fileKey}, file_sha256 = ${shaOf(marked)},
              file_ids = ${JSON.stringify({ sha256: shaOf(marked), ids: [ID], same: [shaOf(page())] })}::text::jsonb
              where path = 'offers.html' and board_id = ${other.boardId}`,
        },
      );
      expect([answer.status, answer.json.code]).toEqual([412, "REVISION_CHANGED"]);
      expect((await held()).html).toBe(marked);
      expect((await put(changed, base)).status).toBe(200);
      expect((await held()).html).toBe(marked.replace("<h1>", "<p>Nouveau</p><h1>"));
    }
  });

  it("a version before another content still names nothing once that content is written", async () => {
    const { put } = await offers();
    await put(marked);
    await put(page());
    await put(marked.replace("Solo", "Équipe"));
    const stale = await put(page(), shaOf(page()));
    expect([stale.status, stale.json.code]).toEqual([412, "REVISION_CHANGED"]);
  });

  it("an element gone takes its id with it: another with its words has none", async () => {
    const { put, held } = await offers();
    await put(marked);
    const other = screenHtml(
      "Offres",
      "<section><h2>Équipe</h2><button>Choisir</button></section>",
    );
    await put(other);
    expect((await held()).html).toBe(other);
  });
});
