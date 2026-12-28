import { beforeEach, describe, expect, it } from "bun:test";
import { AGENT_CAPABILITIES, type AgentCapability } from "@app/types/modules/agents/enums";
import type { BoardPlayDTO, PageChangesResultDTO, PageDTO } from "@app/types/modules/boards/dto";
import type {
  BoardCopyDTO,
  ScreenDTO,
  ScreenFileDTO,
  VariablesDTO,
} from "@app/types/modules/screens/dto";
import type { RestoredDTO, ScreenVersionDTO, VersionDTO } from "@app/types/modules/versions/dto";
import { eq } from "drizzle-orm";
import { one } from "../../../src/db/returning";
import { archiveEntries, boardNodes, boards, boardVersions, screens } from "../../../src/db/schema";
import { serveScreensFile } from "../../../src/modules/screens/origin";
import { expectFail, expectSuccess } from "../../helpers/assertions";
import { clearTestUser, signInMember } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import { insertTestAgentLink } from "../../helpers/factories";
import { sendsJobs } from "../../helpers/jobs";
import {
  DELETE,
  GET,
  PATCH,
  POST,
  PUT,
  withAgent,
  withAuth,
  withRevision,
} from "../../helpers/request";
import { maquettesOf, screenHtml, startScreensStore } from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

/** Nobody's work is lost by a whole write or a restore: what is replaced is in a version or in the archives. */
const app = createTestApp();

const once = () => ({ "idempotency-key": crypto.randomUUID() });
const removed = withAuth({ headers: { "sec-fetch-site": "same-origin" } });

sendsJobs();

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  startScreensStore();
});

/** Camille's board, and what she and her agents do on it, each call expected to succeed. */
async function board() {
  const { user, org } = await signInMember("owner");
  const made = await maquettesOf(org.id);
  const { projectId, boardId } = made;
  const agent = async (name: string) => {
    const link = await insertTestAgentLink(user.id, org.id, {
      projects: [projectId],
      capabilities: AGENT_CAPABILITIES,
      name,
    });
    const put = (path: string, body: Record<string, unknown>) =>
      PUT<{ data: { sha256: string } }>(
        app,
        path,
        body,
        withAgent(link.secret, { headers: once() }),
      );
    return {
      secret: link.secret,
      screen: async (path: string, html: string, place: Record<string, unknown> = {}) => {
        const answer = await PUT<{ data: ScreenDTO }>(
          app,
          `/api/v1/boards/${boardId}/screens/${path}`,
          { html, ...place },
          withAgent(link.secret, { headers: once() }),
        );
        expect(answer.status).toBe(200);
        return answer.json.data;
      },
      part: (name: string, html: string, base?: string) =>
        put(`/api/v1/boards/${boardId}/parts/${name}`, { html, base }),
      sheet: (css: string, base?: string) =>
        put(`/api/v1/projects/${projectId}/variables`, { css, base }),
    };
  };
  const change = async (pageId: string, changes: unknown[]) => {
    const answer = await POST<{ data: PageChangesResultDTO }>(
      app,
      `/api/v1/pages/${pageId}/changes`,
      { changes },
      withAuth({ headers: once() }),
    );
    expect(answer.status).toBe(200);
    return answer.json.data;
  };
  const container = async (
    pageId: string,
    kind: "zone" | "section",
    parentId: string | null = null,
  ) => {
    const id = crypto.randomUUID();
    await change(pageId, [
      { op: "create", id, kind, parentId, name: kind, x: 0, y: 0, w: 900, h: 900 },
    ]);
    return id;
  };
  const named = async () => {
    const answer = await POST<{ data: VersionDTO }>(
      app,
      `/api/v1/boards/${boardId}/versions`,
      { name: "V" },
      withAuth({ headers: once() }),
    );
    expect(answer.status).toBe(201);
    return answer.json.data.id;
  };
  const restore = async (version: string) => {
    const answer = await POST<{ data: RestoredDTO }>(
      app,
      `/api/v1/versions/${version}/restore`,
      undefined,
      withAuth({ headers: once() }),
    );
    expect(answer.status).toBe(200);
    expectSuccess<RestoredDTO>(answer.json);
    return answer.json.data.kept.id;
  };
  const archive = async (what: "pages" | "nodes" | "screens", id: string) =>
    expect((await DELETE(app, `/api/v1/${what}/${id}`, removed)).status).toBe(204);
  const unarchive = async (subjectId: string) => {
    const entry = await one(
      db.select().from(archiveEntries).where(eq(archiveEntries.subjectId, subjectId)),
      "it waits in the archives",
    );
    return POST(
      app,
      `/api/v1/archives/${entry.id}/restore`,
      undefined,
      withAuth({ headers: once() }),
    );
  };
  const file = async (path: string) =>
    GET<{ data: ScreenFileDTO }>(app, `/api/v1/boards/${boardId}/screens/${path}`, withAuth());
  return { user, org, ...made, agent, change, container, named, restore, archive, unarchive, file };
}

const row = (id: string) =>
  one(db.select().from(screens).where(eq(screens.id, id)), "the screen's row stays");
const inArchives = async () =>
  (await db.select({ id: archiveEntries.subjectId }).from(archiveEntries)).map((one) => one.id);
const versions = (boardId: string) =>
  db.select().from(boardVersions).where(eq(boardVersions.boardId, boardId));

describe("a file written whole", () => {
  it("HIS-01: over a screen retouched by hand since the last version, keeps the retouched state first", async () => {
    const { boardId, agent, file } = await board();
    const claude = await agent("Claude");
    await claude.screen("home.html", screenHtml("Accueil"));
    const { sha256 } = (await file("home.html")).json.data;
    const retouched = await POST<{ data: ScreenDTO }>(
      app,
      `/api/v1/boards/${boardId}/screens/home.html/edits`,
      { sha256, edits: [{ kind: "text", at: 5, text: "Bienvenue" }] },
      withAuth({ headers: once() }),
    );
    expect(retouched.status).toBe(200);
    const byHand = (await file("home.html")).json.data;
    expect(byHand.html).toContain("Bienvenue");
    await claude.screen("home.html", screenHtml("Refonte"));
    expect(
      (await versions(boardId)).flatMap((one) => one.snapshot.screens.map((s) => s.sha256)),
    ).toContain(byHand.sha256);
  });

  it("HIS-01: over a screen of a board just copied, keeps the copy first", async () => {
    const { boardId, projectId, agent } = await board();
    const claude = await agent("Claude");
    const { id } = await claude.screen("home.html", screenHtml("Accueil"));
    const { fileSha256: sha256 } = await row(id);
    const copied = await POST<{ data: BoardCopyDTO }>(
      app,
      `/api/v1/boards/${boardId}/copies`,
      { projectId, name: "Copie" },
      withAuth({ headers: once() }),
    );
    expect(copied.status).toBe(201);
    const copy = copied.json.data.id;
    const written = await PUT(
      app,
      `/api/v1/boards/${copy}/screens/home.html`,
      { html: screenHtml("Refonte") },
      withAgent(claude.secret, { headers: once() }),
    );
    expect(written.status).toBe(200);
    expect(
      (await versions(copy)).flatMap((one) => one.snapshot.screens.map((s) => s.sha256)),
    ).toEqual([sha256]);
  });
});

describe("a pass begun over a state no live version holds", () => {
  /** A screen and a part Claude wrote, its pass long over, as `then` leaves the board's versions. */
  const after = async (then: (boardId: string) => Promise<unknown>) => {
    const { boardId, agent, named } = await board();
    const [ours, theirs] = [await agent("Claude"), await agent("Codex")];
    const { id } = await ours.screen("home.html", screenHtml("Accueil"));
    const part = (await ours.part("nav.html", "<nav>Un</nav>")).json.data.sha256;
    await named();
    await db
      .update(boards)
      .set({ openPassLinkId: null, openPassAgent: null, openPassAt: null })
      .where(eq(boards.id, boardId));
    await then(boardId);
    const { fileSha256 } = await row(id);
    expect((await theirs.part("nav.html", "<nav>Deux</nav>", part)).status).toBe(200);
    await theirs.screen("home.html", screenHtml("Refonte"));
    const [kept, ...more] = (await versions(boardId)).filter((one) => one.kind === "pause");
    return { kept, more, files: [fileSha256, part] };
  };

  it("HIS-01: keeps first the files a version made before parts were kept lacks", async () => {
    const { kept, more, files } = await after(async (boardId) => {
      const [version] = await versions(boardId);
      if (!version) throw new Error("a version was named");
      const { parts: _parts, ...older } = version.snapshot;
      await db
        .update(boardVersions)
        .set({ snapshot: older })
        .where(eq(boardVersions.id, version.id));
    });
    expect(more).toEqual([]);
    expect(kept?.snapshot.screens.map((one) => one.sha256)).toEqual(files.slice(0, 1));
    expect(kept?.snapshot.parts?.map((one) => one.sha256)).toEqual(files.slice(1));
  });

  it("HIS-07: keeps first a state whose only version has expired", async () => {
    const { kept, files } = await after((boardId) =>
      db
        .update(boardVersions)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(boardVersions.boardId, boardId)),
    );
    expect(kept?.snapshot.screens.map((one) => one.sha256)).toEqual(files.slice(0, 1));
  });

  it("HIS-01: keeps nothing more when the last version holds it all", async () => {
    expect((await after(async () => {})).kept).toBeUndefined();
  });
});

describe("a part and the variables sheet written whole", () => {
  for (const what of ["part", "sheet"] as const)
    it(`a ${what} someone else wrote since is not written over: said so, then written on what it holds now`, async () => {
      const { agent } = await board();
      const [ours, theirs] = [await agent("Claude"), await agent("Codex")];
      const write = (link: typeof ours, content: string, base?: string) =>
        what === "part" ? link.part("nav.html", content, base) : link.sheet(content, base);
      // A first file, then its own writer's next ones, need nothing.
      expect((await write(ours, "<p>1</p>")).status).toBe(200);
      const read = await write(ours, "<p>2</p>");
      expect(read.status).toBe(200);
      // Read by both; ours adds to it, theirs writes it whole from what it read.
      expect((await write(ours, "<p>2 et 3</p>")).status).toBe(200);
      const over = await write(theirs, "<p>4</p>");
      expect([over.status, over.json]).toEqual([
        412,
        expect.objectContaining({
          code: "REVISION_CHANGED",
          detail: expect.stringMatching(/read it.*redo your change.*base/),
        }),
      ]);
      const now = await write(ours, "<p>2 et 3</p>");
      expect((await write(theirs, "<p>2, 3 et 4</p>", now.json.data.sha256)).status).toBe(200);
      // Sent again, its answer lost: it is there already, and nothing is to be redone.
      expect((await write(theirs, "<p>2, 3 et 4</p>", now.json.data.sha256)).status).toBe(200);
      expect((await write(theirs, "<p>2, 3, 4 et 5</p>")).status).toBe(200);
      // And the other way round.
      expect((await write(ours, "<p>6</p>")).status).toBe(412);
    });

  it("the sheet another left is still read once written over, whatever its new writer writes next", async () => {
    const { projectId, agent } = await board();
    const [ours, theirs] = [await agent("Claude"), await agent("Codex")];
    const first = await ours.sheet(":root { --ink: #111 }");
    await theirs.sheet(":root { --ink: #222 }", first.json.data.sha256);
    await theirs.sheet(":root { --ink: #333 }");
    const read = async (query: string) =>
      (
        await GET<{ data: VariablesDTO }>(
          app,
          `/api/v1/projects/${projectId}/variables${query}`,
          withAgent(theirs.secret),
        )
      ).json.data;
    expect((await read("")).css).toBe(":root { --ink: #333 }");
    expect(await read("?previous=true")).toMatchObject({
      css: ":root { --ink: #111 }",
      sha256: first.json.data.sha256,
    });
  });

  it("HIS-04: a version gives the board its parts back as it held them, one made since staying", async () => {
    const { boardId, agent, named, restore } = await board();
    const [ours, theirs] = [await agent("Claude"), await agent("Codex")];
    const part = async (name: string) =>
      (
        await GET<{ data: ScreenFileDTO }>(
          app,
          `/api/v1/boards/${boardId}/parts/${name}`,
          withAuth(),
        )
      ).json.data?.html;
    const first = await ours.part("nav.html", "<nav>Un</nav>");
    const version = await named();
    await theirs.part("nav.html", "<nav>Deux</nav>", first.json.data.sha256);
    await theirs.part("foot.html", "<p>Pied</p>");
    const kept = await restore(version);
    expect([await part("nav.html"), await part("foot.html")]).toEqual([
      "<nav>Un</nav>",
      "<p>Pied</p>",
    ]);
    // What the restore replaced is in the version it made first.
    await restore(kept);
    expect(await part("nav.html")).toBe("<nav>Deux</nav>");
  });

  it("AGT-05: an agent's restore that changes a part needs `write_screens`", async () => {
    const { user, org, projectId, boardId, agent, named } = await board();
    const [ours, theirs] = [await agent("Claude"), await agent("Codex")];
    const first = await ours.part("nav.html", "<nav>Un</nav>");
    const version = await named();
    await theirs.part("nav.html", "<nav>Deux</nav>", first.json.data.sha256);
    const restoreAs = async (capabilities: readonly AgentCapability[]) => {
      const { secret } = await insertTestAgentLink(user.id, org.id, {
        projects: [projectId],
        capabilities,
      });
      return POST(
        app,
        `/api/v1/versions/${version}/restore`,
        undefined,
        withAgent(secret, { headers: once() }),
      );
    };
    const nav = async () =>
      (
        await GET<{ data: ScreenFileDTO }>(
          app,
          `/api/v1/boards/${boardId}/parts/nav.html`,
          withAuth(),
        )
      ).json.data.html;

    const refused = await restoreAs(["arrange", "delete"]);
    expect(refused.status).toBe(403);
    expectFail(refused.json, "AGENT_CAPABILITY_MISSING");
    expect(await nav()).toBe("<nav>Deux</nav>");

    expect((await restoreAs(["arrange", "write_screens"])).status).toBe(200);
    expect(await nav()).toBe("<nav>Un</nav>");
  });
});

describe("a screen waiting in the archives with what holds it", () => {
  it("is not written over: its path gives a new screen, and each stays whole once its page is back", async () => {
    const { boardId, pageId, otherPageId, agent, archive, unarchive } = await board();
    const claude = await agent("Claude");
    const old = await claude.screen("home.html", screenHtml("Ancien"), { pageId: otherPageId });
    const kept = await row(old.id);
    await archive("pages", otherPageId);
    const fresh = await claude.screen("home.html", screenHtml("Nouveau"));
    expect(fresh.id).not.toBe(old.id);
    expect(fresh.pageId).toBe(pageId);
    expect((await row(old.id)).fileSha256).toBe(kept.fileSha256);

    expect((await unarchive(otherPageId)).status).toBe(200);
    const page = await GET<{ data: PageDTO }>(app, `/api/v1/pages/${otherPageId}`, withAuth());
    expect(page.json.data.screens.map((screen) => screen.id)).toEqual([old.id]);
    // Its path was taken meanwhile: it comes back beside it, its content its own.
    expect(await row(old.id)).toMatchObject({
      path: "home-2.html",
      fileSha256: kept.fileSha256,
      archivedAt: null,
      heldBy: null,
    });
    expect((await row(fresh.id)).path).toBe("home.html");
    expect(
      (await db.select().from(screens).where(eq(screens.boardId, boardId))).map((s) => s.id).sort(),
    ).toEqual([old.id, fresh.id].sort());
  });
});

describe("a version restored", () => {
  for (const holder of ["page", "zone"] as const)
    it(`HIS-04: the screens added since in a ${holder} it brings back from the archives wait there under their own entry`, async () => {
      const { pageId, otherPageId, agent, container, named, restore, archive, unarchive } =
        await board();
      const claude = await agent("Claude");
      const zone = await container(pageId, "zone");
      const place = holder === "page" ? { pageId: otherPageId } : { pageId, parentId: zone };
      const first = await claude.screen("first.html", screenHtml("Un"), place);
      const version = await named();
      const added = await claude.screen("added.html", screenHtml("Deux"), place);
      await archive(holder === "page" ? "pages" : "nodes", holder === "page" ? otherPageId : zone);
      await restore(version);
      expect(await row(first.id)).toMatchObject({ archivedAt: null, heldBy: null });
      expect(await inArchives()).toEqual([added.id]);
      expect((await unarchive(added.id)).status).toBe(200);
      expect(await row(added.id)).toMatchObject({ archivedAt: null, heldBy: null });
    });

  it("HIS-04, ARC-02: a zone in the archives keeps its sections, and comes back with them", async () => {
    const { pageId, agent, container, named, restore, archive, unarchive } = await board();
    const claude = await agent("Claude");
    const version = await named();
    const zone = await container(pageId, "zone");
    const section = await container(pageId, "section", zone);
    const screen = await claude.screen("in.html", screenHtml("Dedans"), {
      pageId,
      parentId: section,
    });
    await archive("nodes", zone);
    await restore(version);
    expect((await unarchive(zone)).status).toBe(200);
    const page = await GET<{ data: PageDTO }>(app, `/api/v1/pages/${pageId}`, withAuth());
    expect(page.json.data.nodes.map((node) => node.id).sort()).toEqual([zone, section].sort());
    expect(page.json.data.screens.map((one) => [one.id, one.parentId])).toEqual([
      [screen.id, section],
    ]);
  });

  it("HIS-04: a zone the version lacks, one of its sections in the archives, goes there too rather than taking it away", async () => {
    const { pageId, container, named, restore, archive, unarchive } = await board();
    const version = await named();
    const zone = await container(pageId, "zone");
    const section = await container(pageId, "section", zone);
    const bare = await container(pageId, "zone");
    await archive("nodes", section);
    await restore(version);
    expect((await inArchives()).sort()).toEqual([section, zone].sort());
    // Holding nothing of the archives, the other is removed, the version made first keeping it.
    expect(await db.select().from(boardNodes).where(eq(boardNodes.id, bare))).toEqual([]);
    expect((await unarchive(zone)).status).toBe(200);
    expect((await unarchive(section)).status).toBe(200);
  });

  it("HIS-04: what was drawn since on a page in the archives is still on it once the version brings it back", async () => {
    const { otherPageId, container, named, restore, archive } = await board();
    const version = await named();
    const zone = await container(otherPageId, "zone");
    await archive("pages", otherPageId);
    await restore(version);
    const page = await GET<{ data: PageDTO }>(app, `/api/v1/pages/${otherPageId}`, withAuth());
    expect(page.json.data.nodes.map((node) => node.id)).toEqual([zone]);
  });

  it("HIS-04: paths exchanged since, and one held by a screen of the archives, are given back", async () => {
    const { pageId, otherPageId, agent, named, restore, archive } = await board();
    const claude = await agent("Claude");
    const a = await claude.screen("home.html", screenHtml("A"), { pageId, x: 0, y: 0 });
    const b = await claude.screen("other.html", screenHtml("B"), { pageId, x: 0, y: 3000 });
    const c = await claude.screen("third.html", screenHtml("C"), { pageId, x: 0, y: 6000 });
    const version = await named();
    const rename = async (id: string, path: string) => {
      const { revision } = await row(id);
      const answer = await PATCH(app, `/api/v1/screens/${id}`, { path }, withRevision(revision));
      expect(answer.status).toBe(200);
    };
    await rename(a.id, "old.html");
    await rename(b.id, "home.html");
    await rename(a.id, "other.html");
    await archive("screens", c.id);
    const hidden = await claude.screen("third.html", screenHtml("D"), { pageId: otherPageId });
    await archive("pages", otherPageId);
    await restore(version);
    expect([(await row(a.id)).path, (await row(b.id)).path, (await row(c.id)).path]).toEqual([
      "home.html",
      "other.html",
      "third.html",
    ]);
    expect((await row(hidden.id)).fileSha256).toBe(
      new Bun.CryptoHasher("sha256").update(screenHtml("D")).digest("hex"),
    );
  });

  it("BRD-29: sets aside a move of a screen read before it, as a zone's", async () => {
    const { pageId, agent, change, named, restore } = await board();
    const claude = await agent("Claude");
    const screen = await claude.screen("home.html", screenHtml("A"), { pageId, x: 0, y: 0 });
    const version = await named();
    await change(pageId, [{ op: "moveScreen", id: screen.id, x: 500, y: 500 }]);
    const read = await GET<{ data: PageDTO }>(app, `/api/v1/pages/${pageId}`, withAuth());
    await restore(version);
    const answer = await change(pageId, [
      { op: "moveScreen", id: screen.id, x: 900, y: 900, base: read.json.data.revision },
    ]);
    expect(answer.skipped).toEqual([expect.objectContaining({ id: screen.id, reason: "changed" })]);
    expect((await row(screen.id)).x).toBe(0);
  });
});

describe("a version played", () => {
  it("HIS-09: its screens are served as they were, their parts too, with the links and the states they had, and nothing else of the board", async () => {
    const { boardId, pageId, agent, named } = await board();
    const claude = await agent("Claude");
    const nav = await claude.part("nav.html", "<nav>Avant</nav>");
    const include = '<boardy-part src="parts/nav.html"></boardy-part>';
    const home = await claude.screen("home.html", `<h1>Un</h1>${include}<a href="cart.html">x</a>`);
    await claude.screen("cart.html", '<p data-cb-when="empty">Vide</p>');
    const version = await named();
    await claude.screen("home.html", "<h1>Deux</h1>", { base: home.sha256 });
    await claude.part("nav.html", "<nav>Après</nav>", nav.json.data.sha256);
    await claude.screen("later.html", "<h1>Plus tard</h1>");

    const answer = await GET<{ data: BoardPlayDTO }>(
      app,
      `/api/v1/versions/${version}/play?page=${pageId}`,
      withAuth(),
    );
    expect(answer.status).toBe(200);
    const { screens: played, prototype, flows } = answer.json.data;
    expect(played.map(({ path }) => path).sort()).toEqual(["cart.html", "home.html"]);
    const [then, cart] = ["home.html", "cart.html"].map((path) =>
      played.find((one) => one.path === path),
    );
    if (!then || !cart) throw new Error("both screens are in it");
    expect(prototype.links).toEqual([{ from: then.id, to: cart.id }]);
    expect(prototype.states).toEqual([{ id: cart.id, names: ["empty"] }]);
    expect(flows.flatMap((flow) => flow.screens).sort()).toEqual([then.id, cart.id].sort());

    const read = async (url: string) => {
      const served = await serveScreensFile(url);
      return served && new TextDecoder().decode(served.body);
    };
    const page = await read(then.url);
    expect(page).toContain("Un</h1>");
    expect(page).toContain("Avant");
    expect(page).not.toContain("Deux");
    const beside = (path: string) => then.url.replace(/home\.html.*$/, path);
    expect(await read(beside("variables.css"))).toBe("");
    for (const path of ["later.html", `images/${then.id}/small.webp`, "parts/nav.html"])
      expect(await read(beside(path))).toBeNull();
    // Its version gone, its addresses open nothing more than a file already read.
    expect(await read(then.url.replace(/\/b\/[^/]{4}/, "/b/AAAA"))).toBeNull();
    expect(boardId).toBe(answer.json.data.boardId);
  });

  it("HIS-09: a screen is followed through the versions, each saying whether its file changed", async () => {
    const { agent, named } = await board();
    const claude = await agent("Claude");
    await claude.screen("cart.html", "<h1>Panier</h1>");
    const none = await named();
    const home = await claude.screen("home.html", "<h1>Un</h1>");
    const first = await named();
    const same = await named();
    await claude.screen("home.html", "<h1>Deux</h1>", { base: home.sha256 });
    const second = await named();
    const answer = await GET<{ data: ScreenVersionDTO[] }>(
      app,
      `/api/v1/screens/${home.id}/versions`,
      withAuth(),
    );
    expect(answer.status).toBe(200);
    const told = new Map(answer.json.data.map((one) => [one.id, one]));
    expect([none, first, same, second].map((id) => told.get(id)?.screen?.id ?? null)).toEqual([
      null,
      home.id,
      home.id,
      home.id,
    ]);
    // An agent's pass closed by the name given is a version too, and the one that says the change.
    const changed = answer.json.data.filter((one) => one.changed);
    expect(changed).toHaveLength(2);
    expect(told.get(same)?.changed).toBe(false);
  });
});
