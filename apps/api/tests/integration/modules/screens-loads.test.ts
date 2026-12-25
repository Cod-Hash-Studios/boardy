import { beforeEach, describe, expect, it } from "bun:test";
import type { ApiResponse } from "@app/types";
import type { BoardOutlineDTO, ImageDTO } from "@app/types/modules/screens/dto";
import { eq, inArray, sql } from "drizzle-orm";
import { rawRows } from "../../../src/db/returning";
import { screenParts, screens, variablesSheets } from "../../../src/db/schema";
import { JOBS_SCHEMA } from "../../../src/integrations/pg-boss";
import { drawScreenImageJob } from "../../../src/modules/screens/jobs";
import { fillLoads } from "../../../src/modules/screens/maintenance";
import { clearTestUser, signInMember } from "../../helpers/auth-mock";
import { db, resetDb } from "../../helpers/db";
import { insertTestAgentLink } from "../../helpers/factories";
import { giveUpForTest, sendsJobs } from "../../helpers/jobs";
import { DELETE, GET, keyed, POST, PUT, withAgent, withAuth } from "../../helpers/request";
import {
  base64,
  maquettesOf,
  ONE_PIXEL_PNG,
  screenHtml,
  startScreensStore,
} from "../../helpers/screens";
import { createTestApp } from "../../helpers/test-app";

/** What each file loads of its project, kept beside it: who is drawn again, and which images are used. */
const app = createTestApp();

sendsJobs();

beforeEach(async () => {
  await resetDb();
  clearTestUser();
  startScreensStore();
  await forgetJobs();
});

type Answer<T> = ApiResponse<T> & { code?: string };

const forgetJobs = () =>
  db.execute(
    sql`delete from ${sql.identifier(JOBS_SCHEMA)}.job where name = ${drawScreenImageJob.name}`,
  );

/** The screens whose drawing waits, in the order pg-boss fetches them. */
const queued = async () =>
  rawRows<{ data: { screenId: string } }>(
    await db.execute(
      sql`select data from ${sql.identifier(JOBS_SCHEMA)}.job where name = ${drawScreenImageJob.name} and state = 'created' order by priority desc, created_on`,
    ),
  ).map((row) => row.data.screenId);

const LINKED = '<link rel="stylesheet" href="variables.css">';
const PART = (name: string) => `<boardy-part src="parts/${name}.html"></boardy-part>`;

async function world() {
  const { user, org } = await signInMember("owner");
  const made = await maquettesOf(org.id);
  const link = await insertTestAgentLink(user.id, org.id, { projects: [made.projectId] });
  const key = () => keyed(link);
  const put = async (path: string, body: unknown) => {
    const answer = await PUT<Answer<{ id: string }>>(app, path, body, key());
    expect(answer.status).toBe(200);
    return answer.json.data;
  };
  const board = `/api/v1/boards/${made.boardId}`;
  return {
    ...made,
    org,
    screen: async (name: string, body = "") =>
      (await put(`${board}/screens/${name}.html`, { html: screenHtml(name, body) })).id,
    part: (name: string, html: string) => put(`${board}/parts/${name}.html`, { html }),
    variables: (css: string) => put(`/api/v1/projects/${made.projectId}/variables`, { css }),
    asset: (name: string) =>
      put(`/api/v1/projects/${made.projectId}/assets/${name}`, {
        mediaType: "image/png",
        data: base64(ONE_PIXEL_PNG),
      }),
    outline: async (since?: string) =>
      (
        await GET<Answer<BoardOutlineDTO>>(
          app,
          `${board}/outline${since ? `?since=${since}` : ""}`,
          withAgent(link.secret),
        )
      ).json.data,
    image: async (name: string) =>
      (
        await GET<Answer<ImageDTO>>(
          app,
          `${board}/screens/${name}.html/image?size=small`,
          withAgent(link.secret),
        )
      ).json.data,
  };
}

/** Each screen's image recorded as drawn now, as its worker would leave it. */
const drawn = async (ids: readonly string[]) => {
  await db
    .update(screens)
    .set({ imageRevision: screens.contentRevision, imageW: screens.w, imageH: screens.h })
    .where(inArray(screens.id, [...ids]));
  await forgetJobs();
};

describe("the variables sheet written", () => {
  it("draws again the screens that load it, themselves or by a part, and no other", async () => {
    const { screen, part, variables } = await world();
    await part("nav", `${LINKED}<nav>Pomelo</nav>`);
    const own = await screen("own", LINKED);
    const byPart = await screen("by-part", PART("nav"));
    const none = await screen("none");
    await drawn([own, byPart, none]);
    await variables(":root{--encre:#111}");
    expect((await queued()).sort()).toEqual([own, byPart].sort());
  });

  it("written several times in a row, draws each screen once, and a screen just written goes first", async () => {
    const { screen, variables } = await world();
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) ids.push(await screen(`s-${i}`, LINKED));
    await drawn(ids);
    await variables(":root{--encre:#111}");
    await variables(":root{--encre:#222}");
    await variables(":root{--encre:#333}");
    expect((await queued()).sort()).toEqual([...ids].sort());
    const fresh = await screen("fresh");
    expect((await queued())[0]).toBe(fresh);
  });

  it("written while a screen's drawing is recorded, leaves it owed a drawing", async () => {
    const { screen, variables } = await world();
    const id = await screen("own", LINKED);
    await drawn([id]);
    await variables(":root{--encre:#111}");
    await drawn([id]);
    await variables(":root{--encre:#222}");
    expect(await queued()).toEqual([id]);
  });
});

describe("an outline's images", () => {
  it("says which the board loads: by a screen, a part it includes or the sheet; the others not", async () => {
    const { screen, part, variables, asset, outline } = await world();
    for (const name of ["a.png", "b.png", "c.png", "d.png"]) await asset(name);
    await part("nav", '<img src="./assets/b.png">');
    await variables(".x{background:url(assets/c.png)}");
    await screen("home", `${LINKED}${PART("nav")}<video poster="assets/a.png"></video>`);
    const { assets } = await outline();
    expect(assets.map((one) => [one.path, one.used])).toEqual([
      ["assets/a.png", true],
      ["assets/b.png", true],
      ["assets/c.png", true],
      ["assets/d.png", false],
    ]);
  });

  it("never says an image unused while a file was not read, as one an earlier release wrote; the cleanup reads it", async () => {
    const { screen, part, variables, asset, outline } = await world();
    await asset("a.png");
    await asset("d.png");
    await part("nav", "<nav></nav>");
    await variables(":root{}");
    const id = await screen("home", `${PART("nav")}<img src="assets/a.png">`);
    await db.update(screens).set({ loads: null });
    await db.update(screenParts).set({ loads: null });
    await db.update(variablesSheets).set({ loads: null });
    expect((await outline()).assets.map((one) => one.used)).toEqual([null, null]);
    // A release that knows nothing of the column rewrote the file: what was read is of another.
    await db
      .update(screens)
      .set({ loads: { sha256: "another", paths: ["assets/d.png"] } })
      .where(eq(screens.id, id));
    expect((await outline()).assets.map((one) => one.used)).toEqual([null, null]);
    expect(await fillLoads()).toBe(3);
    expect((await outline()).assets.map((one) => one.used)).toEqual([true, false]);
    expect(await fillLoads()).toBe(0);
  });
});

describe("a drawing given up on", () => {
  it("is said with its reason once its last attempts failed, until the screen is written again", async () => {
    const { org, screen, image } = await world();
    const id = await screen("home");
    const payload = { organizationId: org.id, screenId: id };
    await giveUpForTest(drawScreenImageJob, payload, null);
    expect((await image("home")).failure).toBeNull();
    await giveUpForTest(drawScreenImageJob, { ...payload, again: "after-failure" }, null);
    expect(await image("home")).toMatchObject({ status: "drawing", failure: "error" });
    await screen("home", "<p>Plus simple</p>");
    expect((await image("home")).failure).toBeNull();
  });

  it("is tried again by a write of the sheet the screen loads", async () => {
    const { org, screen, variables } = await world();
    const id = await screen("home", LINKED);
    const payload = { organizationId: org.id, screenId: id, again: "after-failure" };
    await giveUpForTest(drawScreenImageJob, payload, null);
    await forgetJobs();
    await variables(":root{}");
    expect(await queued()).toEqual([id]);
  });
});

describe("an outline since another", () => {
  /** The writes made so far, sent back past the margin an answer's `asOf` keeps. */
  const settle = async () => {
    await db.execute(sql`update audit_log set created_at = created_at - interval '1 minute'`);
    await db.execute(sql`update archive_entry set deleted_at = deleted_at - interval '1 minute'`);
  };

  it("names what was written, renamed, moved and archived since, and nothing else", async () => {
    const { screen, part, variables, asset, outline, pageId } = await world();
    const home = await screen("home");
    await screen("kept");
    const gone = await screen("gone");
    await part("nav", "<nav></nav>");
    await settle();
    const { asOf, changes } = await outline();
    expect(changes).toBeNull();
    expect((await outline(asOf)).changes).toEqual({
      pages: [],
      screens: [],
      parts: [],
      assets: [],
      variables: false,
      removed: [],
    });
    await screen("home", "<p>v2</p>");
    await part("nav", "<nav>v2</nav>");
    await variables(":root{}");
    await asset("a.png");
    const hand = (revision: number) =>
      withAuth({
        headers: { "idempotency-key": crypto.randomUUID(), "if-match": `"${revision}"` },
      });
    const kept = await db.select().from(screens).where(eq(screens.id, gone));
    expect(
      (await DELETE(app, `/api/v1/screens/${gone}`, hand(kept[0]?.revision ?? 0))).status,
    ).toBe(204);
    expect((await outline(asOf)).changes).toEqual({
      pages: [],
      screens: ["home.html"],
      parts: ["parts/nav.html"],
      assets: ["assets/a.png"],
      variables: true,
      removed: [{ kind: "screen", name: "gone" }],
    });
    // Its page rearranged by hand: the page is named.
    const moved = await POST(
      app,
      `/api/v1/pages/${pageId}/changes`,
      { changes: [{ op: "moveScreen", id: home, x: 900, y: 900 }] },
      hand(1),
    );
    expect(moved.status).toBe(200);
    expect((await outline(asOf)).changes?.pages).toEqual([pageId]);
  });

  it("asks for the whole when it cannot tell: too long ago", async () => {
    const { outline } = await world();
    expect((await outline("2020-01-01T00:00:00.000Z")).changes).toBeNull();
  });
});
