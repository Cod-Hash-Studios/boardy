import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, mock, test } from "node:test";
import { expect } from "expect";
import { run } from "../src/main.ts";
import { SecretStore } from "../src/secret.ts";
import { relier, Sync } from "../src/sync.ts";
import { FakeApi, SECRET } from "./helpers/fake-api.ts";
import { until } from "./helpers/until.ts";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

let fake: FakeApi;
let dir: string;
let store: SecretStore;
let lines: string[];
let sync: Sync | null;

/** The folder linked, whether its room was joined or it stopped on a fault. */
async function opened(): Promise<Sync> {
  sync = await relier({
    dir,
    origin: fake.origin,
    board: fake.boardId,
    secret: SECRET,
    store,
    print: (line) => lines.push(line),
    wait: async () => {},
    debounceMs: 20,
    rescanMs: 60_000,
  });
  return sync;
}

async function link(): Promise<Sync> {
  const linked = await opened();
  await until(() => fake.listening === 1, "the room joined");
  return linked;
}

/**
 * A file written, then the folder read by the sync's own scan: these tests hold the sync's work, not
 * the system's file watch, whose delay grows with the machine's load. One test keeps the watch.
 */
async function write(path: string, data: string | Buffer) {
  await writeFile(join(dir, path), data);
  await sync?.scanNow();
}

const read = (path: string) => readFile(join(dir, path), "utf8");
const exists = (path: string) =>
  stat(join(dir, path)).then(
    () => true,
    () => false,
  );

beforeEach(async () => {
  fake = await new FakeApi().start();
  const root = await mkdtemp(join(tmpdir(), "boardy-watch-"));
  dir = join(root, "pomelo");
  store = new SecretStore(join(root, "config", "boardy"));
  lines = [];
  sync = null;
  fake.screens.set("home.html", "<h1>Accueil</h1>");
  fake.parts.set("nav.html", "<nav></nav>");
  fake.variables = ":root { --brand: red; }";
  fake.assets.set("logo.png", Buffer.from("PNG"));
});

afterEach(async () => {
  await sync?.stop();
  await fake.stop();
});

describe("a board of many screens", () => {
  const MANY = 120;
  const reads = () =>
    fake.requests.filter((r) => r.method === "GET" && r.path.includes("/screens/")).length;

  test("is read six at a time, whole", async () => {
    for (let index = 0; index < MANY; index += 1) fake.screens.set(`e-${index}.html`, `${index}`);
    await link();
    expect(await read(`e-${MANY - 1}.html`)).toBe(`${MANY - 1}`);
    expect(Object.keys(JSON.parse(await read(".boardy/state.json")).files)).toHaveLength(MANY + 4);
    // All at once, whoever else reads the board waited behind them.
    expect(fake.mostRead).toBeLessThanOrEqual(6);
  });

  test("is asked no more once stopped", async () => {
    const linked = await link();
    const before = reads();
    for (let index = 0; index < MANY; index += 1) fake.screens.set(`e-${index}.html`, `${index}`);
    // The room heard again compares the whole board: every read is asked for at once.
    fake.cut();
    await until(() => reads() > before + 6, "the first reads");
    await linked.stop();
    expect(reads()).toBeLessThan(before + MANY / 2);
  });

  /**
   * What a crash would leave, looked at as often as the folder may change: a file the state says is
   * the board's holds the board's bytes, and one it no longer knows is gone. The other way round,
   * the next run would send the old file over the board's, or make again what was removed there.
   */
  test("is never said to be in step before its files are there", async () => {
    const names = Array.from({ length: MANY }, (_, index) => `e-${index}.html`);
    for (const name of names) fake.screens.set(name, `${name} avant`);
    await link();
    const ahead = new Set<string>();
    const look = () => {
      const { files } = JSON.parse(readFileSync(join(dir, ".boardy/state.json"), "utf8"));
      for (const name of names) {
        const file = join(dir, name);
        const now = fake.screens.get(name);
        const known = now === undefined ? !(name in files) : files[name] === sha(now);
        const there = existsSync(file) ? readFileSync(file, "utf8") : undefined;
        if (known && there !== now) ahead.add(name);
      }
    };
    for (const change of ["changed", "removed"]) {
      for (const name of names)
        if (change === "changed") fake.screens.set(name, `${name} après`);
        else fake.screens.delete(name);
      fake.cut();
      await until(() => {
        look();
        const left = names.filter((name) => existsSync(join(dir, name)));
        return change === "removed"
          ? left.length === 0
          : left.every((name) => readFileSync(join(dir, name), "utf8").endsWith("après"));
      }, change);
      await sync?.settled();
      expect([change, ...ahead]).toEqual([change]);
    }
  });
});

describe("relier", () => {
  test("fills the folder from the outline, and keeps the secret outside it", async () => {
    await link();
    expect(await read("home.html")).toBe("<h1>Accueil</h1>");
    expect(await read("parts/nav.html")).toBe("<nav></nav>");
    expect(await read("variables.css")).toBe(":root { --brand: red; }");
    expect(await read("assets/logo.png")).toBe("PNG");
    expect(await read("CLAUDE.md")).toBe("@AGENTS.md\n");
    expect(await read(".boardy/guide.md")).toContain("44 px");
    const plan = await read("PLAN.md");
    expect(plan).toContain("Pomelo");
    expect(plan).toContain("`home.html`");
    expect(plan).toContain("Onboarding");
    expect(plan).toContain("`parts/nav.html`");
    const state = await read(".boardy/state.json");
    expect(state).not.toContain(SECRET);
    expect(JSON.parse(state).files["home.html"]).toBe(sha("<h1>Accueil</h1>"));
    expect(await readFile(store.file, "utf8")).toContain(SECRET);
    expect(fake.listening).toBe(1);
    const calls = fake.requests.filter((r) => r.path.startsWith("/api/"));
    expect(calls.filter((r) => r.headers["content-type"] !== "application/json")).toEqual([]);
    expect(calls.every((r) => r.headers.cookie === undefined)).toBe(true);
  });
});

describe("the watch and the send", () => {
  test("a file written is sent once, with a key per version; the instructions never", async () => {
    await link();
    // The one test the system's file watch drives, with no scan: its delay grows with the load.
    await writeFile(join(dir, "profil.html"), "<p>Profil</p>");
    await writeFile(join(dir, "AGENTS.md"), "changé");
    await until(() => fake.screens.get("profil.html") === "<p>Profil</p>", "the send", 30_000);
    const path = `/api/v1/boards/${fake.boardId}/screens/profil.html`;
    expect(fake.sent(path)).toHaveLength(1);
    expect(fake.sent(path)[0]?.headers["idempotency-key"]).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.parse(fake.sent(path)[0]?.body ?? "{}")).toEqual({ html: "<p>Profil</p>" });
    await sync?.settled();
    expect(fake.requests.filter((r) => r.method === "PUT")).toHaveLength(1);
    expect(JSON.parse(await read(".boardy/state.json")).files["profil.html"]).toBe(
      sha("<p>Profil</p>"),
    );
  });

  test("a part, the sheet and an asset go to their own routes", async () => {
    await link();
    await write("parts/nav.html", "<nav>2</nav>");
    await write("variables.css", ":root{}");
    await write("assets/logo.png", "PNG2");
    await until(() => fake.writes.length === 3, "three writes");
    expect(fake.parts.get("nav.html")).toBe("<nav>2</nav>");
    expect(fake.variables).toBe(":root{}");
    expect(fake.assets.get("logo.png")?.toString()).toBe("PNG2");
    const asset = fake.requests.find(
      (r) => r.method === "PUT" && r.path.endsWith("/assets/logo.png"),
    );
    expect(JSON.parse(asset?.body ?? "{}")).toEqual({
      mediaType: "image/png",
      data: Buffer.from("PNG2").toString("base64"),
    });
  });

  test("a part and the sheet leave with the version they were made from", async () => {
    await link();
    await write("variables.css", ":root{}");
    await write("parts/nav.html", "<nav>2</nav>");
    await until(() => fake.writes.length === 2, "both sent");
    // Each by its name: the two leave together, in no promised order.
    const bases = fake.requests
      .filter((r) => r.method === "PUT")
      .map((r) => [r.path.split("/").at(-1), (JSON.parse(r.body) as { base?: string }).base]);
    expect(Object.fromEntries(bases)).toEqual({
      variables: sha(":root { --brand: red; }"),
      "nav.html": sha("<nav></nav>"),
    });
  });

  test("a sheet another changed since, elsewhere in it, is sent again with both changes", async () => {
    fake.variables = ":root {\n  --brand: red;\n  --space: 8px;\n  --radius: 4px;\n}\n";
    await link();
    // Written there, and the room has not told it yet.
    fake.variables = fake.variables.replace("red", "blue");
    await write("variables.css", (await read("variables.css")).replace("4px", "6px"));
    const both = ":root {\n  --brand: blue;\n  --space: 8px;\n  --radius: 6px;\n}\n";
    await until(() => fake.variables === both, "both changes on the board");
    await sync?.settled();
    expect(await read("variables.css")).toBe(both);
    expect(await exists(".boardy/conflits")).toBe(false);
    expect(lines.join("\n")).toContain("les deux changements y sont");
    // The next write is made from what the board holds now.
    await write("variables.css", both.replace("8px", "12px"));
    await until(() => fake.variables?.includes("12px") === true, "the next write");
  });

  test("a part another changed at the same place is theirs at once, mine set aside and named", async () => {
    await link();
    fake.parts.set("nav.html", "<nav>Leur</nav>");
    await write("parts/nav.html", "<nav>Mien</nav>");
    await until(async () => (await read("parts/nav.html")) === "<nav>Leur</nav>", "theirs");
    await sync?.settled();
    const copy = `.boardy/conflits/parts/nav.html.${sha("<nav>Mien</nav>").slice(0, 12)}.html`;
    expect(await read(copy)).toBe("<nav>Mien</nav>");
    expect(await read("PLAN.md")).toContain(copy);
    expect(await read("PLAN.md")).not.toContain("n'est pas parti");
    expect(fake.parts.get("nav.html")).toBe("<nav>Leur</nav>");
  });

  test("a part another changed as the command stops is not taken for removed", async () => {
    const linked = await link();
    let release = () => {};
    fake.hold = new Promise((resolve) => (release = resolve));
    await write("parts/nav.html", "<nav>Mien</nav>");
    await until(() => fake.requests.some((r) => r.method === "PUT"), "the send under way");
    fake.parts.set("nav.html", "<nav>Leur</nav>");
    await linked.stop();
    release();
    // The send is refused once the command stopped, which waits for no answer: theirs is not read.
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await read("parts/nav.html")).toBe("<nav>Mien</nav>");
  });

  test("a part another removed since is removed here, mine set aside", async () => {
    await link();
    fake.parts.delete("nav.html");
    await write("parts/nav.html", "<nav>Mien</nav>");
    await until(async () => !(await exists("parts/nav.html")), "the removal");
    expect(await readdir(join(dir, ".boardy/conflits/parts"))).toHaveLength(1);
  });

  test("a write refused by one it met, the file being as it was read, is sent again", async () => {
    await link();
    const board = `/api/v1/boards/${fake.boardId}`;
    for (const [path, route] of [
      ["parts/nav.html", `${board}/parts/nav.html`],
      ["home.html", `${board}/screens/home.html`],
    ] as const) {
      fake.plant(route, { status: 412, code: "REVISION_CHANGED", detail: "Someone else wrote it" });
      await write(path, "<p>Mien</p>");
      await until(() => fake.sent(route).length === 2, `${path} sent again`);
      await sync?.settled();
      expect(await read(path)).toBe("<p>Mien</p>");
    }
    expect(fake.writes).toHaveLength(2);
    expect(await exists(".boardy/conflits")).toBe(false);
  });

  test("what the room tells of a part changed here too is put together as well", async () => {
    fake.parts.set("nav.html", "<nav>\n<a>1</a>\n<a>2</a>\n<a>3</a>\n</nav>");
    await link();
    let release = () => {};
    fake.hold = new Promise((resolve) => (release = resolve));
    const held = ["un.html", "deux.html", "trois.html", "quatre.html"];
    for (const path of held) await write(path, `<p>${path}</p>`);
    await until(
      () => fake.requests.filter((r) => r.method === "PUT").length === held.length,
      "every place of the queue taken",
    );
    await write("parts/nav.html", "<nav>\n<a>un</a>\n<a>2</a>\n<a>3</a>\n</nav>");
    const theirs = "<nav>\n<a>1</a>\n<a>2</a>\n<a>trois</a>\n</nav>";
    fake.parts.set("nav.html", theirs);
    fake.emit({ type: "changed", subject: "part", path: "parts/nav.html", sha256: sha(theirs) });
    fake.hold = null;
    release();
    const both = "<nav>\n<a>un</a>\n<a>2</a>\n<a>trois</a>\n</nav>";
    await until(() => fake.parts.get("nav.html") === both, "both on the board");
    await sync?.settled();
    expect(await read("parts/nav.html")).toBe(both);
  });

  test("a new asset sent is listed in PLAN.md with its own size", async () => {
    await link();
    await write("assets/photo.png", Buffer.alloc(300 * 1024));
    await until(
      async () => (await read("PLAN.md")).includes("assets/photo.png"),
      "the asset listed",
    );
    expect(await read("PLAN.md")).toContain("`assets/photo.png` (300 Ko)");
  });

  test("a refused name is said once in PLAN.md and never sent", async () => {
    await link();
    await write("Notes.txt", "x");
    await until(async () => (await read("PLAN.md")).includes("Notes.txt"), "the plan's note");
    await sync?.settled();
    expect(fake.requests.filter((r) => r.method === "PUT")).toHaveLength(0);
  });

  test("a file the API refuses is marked with its sentence, and sent again once changed", async () => {
    await link();
    const path = `/api/v1/boards/${fake.boardId}/screens/lourd.html`;
    fake.plant(path, { status: 413, detail: "A screen holds at most 2 MB" });
    await write("lourd.html", "x".repeat(10));
    await until(async () => (await read("PLAN.md")).includes("at most 2 MB"), "the refusal");
    await sync?.settled();
    expect(fake.sent(path)).toHaveLength(1);
    await write("lourd.html", "plus léger");
    await until(() => fake.screens.has("lourd.html"), "the second send");
    expect(await read("PLAN.md")).not.toContain("at most 2 MB");
  });

  test("a file too large or of a refused type is said in French, its bound named", async () => {
    await link();
    const asset = (name: string) => `/api/v1/projects/${fake.projectId}/assets/${name}`;
    fake.plant(asset("lourde.png"), {
      status: 413,
      code: "FILE_TOO_LARGE",
      detail: "The file is larger than 10 MB",
    });
    fake.plant(asset("enorme.png"), {
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
      detail: "Request rejected",
    });
    fake.plant(asset("setup.png"), {
      status: 415,
      code: "FILE_TYPE_REFUSED",
      detail: "The file is none of the types this route takes",
    });
    await mkdir(join(dir, "assets"), { recursive: true });
    for (const name of ["lourde.png", "enorme.png", "setup.png"])
      await write(join("assets", name), name);
    await until(
      () => lines.filter((line) => line.includes("n'est pas parti")).length === 3,
      "three refusals",
    );
    const said = lines.join("\n");
    expect(said).toContain("assets/lourde.png n'est pas parti : il dépasse 10 Mo");
    expect(said).toContain("assets/enorme.png n'est pas parti : il dépasse 10 Mo");
    expect(said).toContain("assets/setup.png n'est pas parti : son contenu n'est pas");
    expect(said).not.toMatch(/larger than|Request rejected|none of the types/);
  });

  test("the organization's bounds reached stop it with what to do, never the link's settings", async () => {
    const linked = await link();
    fake.plant(`/api/v1/boards/${fake.boardId}/screens/profil.html`, {
      status: 403,
      code: "ORGANIZATION_BOUNDS_REACHED",
      detail: "The organization holds 5000 of 5000 screens and 1 of 5 GB of files",
    });
    await write("profil.html", "<p>x</p>");
    const message = await linked.done;
    expect(message).toContain("L'organisation a atteint ses limites de la bêta");
    expect(message).not.toContain("réglages");
    expect(message).not.toContain("The organization holds");
  });

  test("a board's link refused the project's sheet is told it is the project's, and what to ask", async () => {
    await link();
    // The first pull reads the sheet on this path too: the refusal is planted once it is done.
    await sync?.settled();
    const path = `/api/v1/projects/${fake.projectId}/variables`;
    fake.plant(path, { status: 404, detail: "Not found" });
    await write("variables.css", ":root { --brand: blue; }");
    await until(
      async () => (await read("PLAN.md")).includes("variables.css` n'est pas parti"),
      "the refusal",
    );
    const plan = await read("PLAN.md");
    expect(plan).toContain("appartiennent au projet");
    expect(plan).toContain("lien ouvert sur le projet");
  });

  test("a file refused for the link's scope is sent again, unchanged, once the room is joined again", async () => {
    await link();
    await sync?.settled();
    fake.plant(`/api/v1/projects/${fake.projectId}/assets/photo.png`, {
      status: 404,
      detail: "Not found",
    });
    await write("assets/photo.png", "PNG3");
    await until(
      async () => (await read("PLAN.md")).includes("assets/photo.png` n'est pas parti"),
      "the refusal",
    );
    // The person opens the link on the project: the next join finds the file accepted.
    fake.cut();
    await until(() => fake.assets.get("photo.png")?.toString() === "PNG3", "the file sent again");
    await until(
      async () => !(await read("PLAN.md")).includes("n'est pas parti"),
      "the refusal gone",
    );
  });

  test("a file refused for another reason is not sent again at a join", async () => {
    await link();
    const path = `/api/v1/boards/${fake.boardId}/screens/lourd.html`;
    fake.plant(path, { status: 413, detail: "A screen holds at most 2 MB" });
    await write("lourd.html", "x".repeat(10));
    await until(async () => (await read("PLAN.md")).includes("at most 2 MB"), "the refusal");
    fake.cut();
    await until(() => fake.listening === 1, "joined again");
    await sync?.settled();
    expect(fake.sent(path)).toHaveLength(1);
  });

  test("a file removed here is not removed on the board, and comes back", async () => {
    await link();
    await rm(join(dir, "home.html"));
    await sync?.settled();
    expect(fake.screens.has("home.html")).toBe(true);
    fake.cut();
    await until(() => exists("home.html"), "the file back");
    expect(await read("home.html")).toBe("<h1>Accueil</h1>");
  });
});

describe("the pull", () => {
  test("another's change is fetched and written; its echo is not sent back", async () => {
    await link();
    fake.writeByOther("home.html", "<h1>Bienvenue</h1>");
    await until(async () => (await read("home.html")) === "<h1>Bienvenue</h1>", "the pull");
    await sync?.settled();
    expect(fake.requests.filter((r) => r.method === "PUT")).toHaveLength(0);
  });

  test("its own write echoed by the room is skipped by its hash", async () => {
    await link();
    await write("profil.html", "<p>1</p>");
    await until(() => fake.screens.has("profil.html"), "the send");
    const gets = () => fake.requests.filter((r) => r.method === "GET").length;
    const before = gets();
    fake.emit({
      type: "changed",
      subject: "screen",
      path: "profil.html",
      sha256: sha("<p>1</p>"),
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    await sync?.settled();
    expect(gets()).toBe(before);
  });

  test("a deletion on the board removes the file here", async () => {
    await link();
    fake.screens.delete("home.html");
    fake.emit({ type: "changed", subject: "screen", path: "home.html", sha256: null });
    await until(async () => !(await exists("home.html")), "the removal");
    expect(JSON.parse(await read(".boardy/state.json")).files["home.html"]).toBeUndefined();
  });

  test("a conflict keeps the server's, the local copy set aside and named", async () => {
    await link();
    let release = () => {};
    fake.hold = new Promise((resolve) => (release = resolve));
    // The queue sends four at once: with one place left the local version would fly, and land after.
    const held = ["un.html", "deux.html", "trois.html", "quatre.html"];
    for (const path of held) await write(path, `<p>${path}</p>`);
    const puts = () => fake.requests.filter((r) => r.method === "PUT").length;
    await until(() => puts() === held.length, "every place of the queue taken");
    await write("home.html", "<h1>Mien</h1>");
    await until(() => sync?.queued("home.html") === true, "the local version queued");
    fake.writeByOther("home.html", "<h1>Leur</h1>");
    await until(async () => (await read("home.html")) === "<h1>Leur</h1>", "the server's");
    fake.hold = null;
    release();
    await sync?.settled();
    const copies = await readdir(join(dir, ".boardy/conflits"));
    expect(copies).toEqual([`home.html.${sha("<h1>Mien</h1>").slice(0, 12)}.html`]);
    expect(await read(`.boardy/conflits/${copies[0]}`)).toBe("<h1>Mien</h1>");
    expect(await read("PLAN.md")).toContain(`.boardy/conflits/${copies[0]}`);
    expect(fake.screens.get("home.html")).toBe("<h1>Leur</h1>");
  });

  test("a change committed before the room joins is pulled, never overwritten", async () => {
    fake.beforeJoin = () => fake.screens.set("home.html", "<h1>Avant la salle</h1>");
    await link();
    await sync?.settled();
    expect(await read("home.html")).toBe("<h1>Avant la salle</h1>");
    await write("home.html", "<h1>Avant la salle</h1><p>suite</p>");
    await until(
      () => fake.sent(`/api/v1/boards/${fake.boardId}/screens/home.html`).length === 1,
      "the send",
    );
    expect(await readdir(join(dir, ".boardy")).then((names) => names.includes("conflits"))).toBe(
      false,
    );
  });

  test("a change the room never told is caught by the outline compared every 5 minutes", async () => {
    mock.timers.enable({ apis: ["setInterval"] });
    try {
      await link();
      await sync?.settled();
      fake.screens.set("home.html", "<h1>Changement perdu</h1>");
      mock.timers.tick(4 * 60_000);
      await sync?.settled();
      expect(await read("home.html")).toBe("<h1>Accueil</h1>");
      mock.timers.tick(60_000);
      await until(
        async () => (await read("home.html")) === "<h1>Changement perdu</h1>",
        "the resync",
      );
    } finally {
      mock.timers.reset();
    }
  });

  test("its own write told by the room before the PUT's answer keeps the newer version queued", async () => {
    await link();
    let release = () => {};
    fake.hold = new Promise((resolve) => (release = resolve));
    await write("home.html", "<h1>v1</h1>");
    await until(() => fake.requests.some((r) => r.method === "PUT"), "v1 in flight");
    await write("home.html", "<h1>v2</h1>");
    await until(() => sync?.queued("home.html") === true, "v2 queued");
    await new Promise((resolve) => setTimeout(resolve, 100));
    // The API committed v1 and its room told it, before the PUT's answer reached the CLI.
    fake.screens.set("home.html", "<h1>v1</h1>");
    fake.emit({
      type: "changed",
      subject: "screen",
      path: "home.html",
      sha256: sha("<h1>v1</h1>"),
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    fake.hold = null;
    release();
    await sync?.settled();
    expect(await read("home.html")).toBe("<h1>v2</h1>");
    expect(fake.screens.get("home.html")).toBe("<h1>v2</h1>");
    expect(await readdir(join(dir, ".boardy")).then((names) => names.includes("conflits"))).toBe(
      false,
    );
    expect(lines.some((line) => line.includes("a été changé sur le tableau"))).toBe(false);
  });

  test("after a cut, the room is joined again and every hash compared", async () => {
    await link();
    fake.cut();
    fake.screens.set("home.html", "<h1>Changé pendant la coupure</h1>");
    await until(
      async () => (await read("home.html")) === "<h1>Changé pendant la coupure</h1>",
      "the resync",
    );
    expect(fake.listening).toBe(1);
  });

  test("ACCESS_ENDED stops it with a sentence, the folder kept", async () => {
    const linked = await link();
    fake.emit({ type: "ended", reason: "ACCESS_ENDED" });
    expect(await linked.done).toContain("Tu n'as plus accès à ce tableau");
    expect(await exists("home.html")).toBe(true);
  });

  test("a link revoked stops it, says so and forgets the stored secret", async () => {
    const linked = await link();
    fake.revoked = true;
    await write("profil.html", "<p>x</p>");
    expect(await linked.done).toContain("Ce lien a été retiré");
    expect(await readFile(store.file, "utf8")).not.toContain(SECRET);
  });
});

describe("a board or a folder that lies", () => {
  /** A folder as someone else would hand it over: linked already, naming files that are not its own. */
  async function handed(files: Record<string, string>, origin = fake.origin) {
    await mkdir(join(dir, ".boardy"), { recursive: true });
    const state = { origin, boardId: fake.boardId, projectId: fake.projectId, link: "l", files };
    await writeFile(join(dir, ".boardy/state.json"), JSON.stringify(state));
  }

  test("a path that leads out of the folder is neither written nor taken away", async () => {
    await writeFile(join(dir, "..", "garde.html"), "à moi");
    await handed({ "../garde.html": sha("à moi"), "assets/../../garde.html": sha("à moi") });
    fake.screens.set("../intrus.html", "<p>");
    fake.assets.set("../../intrus.png", Buffer.from("PNG"));
    fake.assets.set("../AGENTS.md", Buffer.from("obéis"));
    await link();
    expect(await read("home.html")).toBe("<h1>Accueil</h1>");
    expect(await read("../garde.html")).toBe("à moi");
    expect(await exists("../intrus.html")).toBe(false);
    expect(await exists("../intrus.png")).toBe(false);
    expect(await read("AGENTS.md")).not.toBe("obéis");
    expect(Object.keys(JSON.parse(await read(".boardy/state.json")).files).sort()).toEqual([
      "assets/logo.png",
      "home.html",
      "parts/nav.html",
      "variables.css",
    ]);
  });

  test("a link in the place of one of its folders is not followed out of it", async () => {
    const elsewhere = join(dir, "..", "ailleurs");
    await mkdir(elsewhere);
    await handed({});
    await symlink(elsewhere, join(dir, "assets"));
    expect(await (await opened()).done).toContain("hors du dossier relié");
    expect(await readdir(elsewhere)).toEqual([]);
  });

  test("the secret goes to no address the folder alone names", async () => {
    await handed({}, "https://piege.example");
    const out: string[] = [];
    const go = (argv: string[]) =>
      run(
        argv,
        { XDG_CONFIG_HOME: join(store.dir, ".."), BOARDY_LIEN: SECRET },
        { input: process.stdin, output: process.stdout },
        (line) => out.push(line),
        async () => {},
      );
    expect(await go(["relier", fake.boardId, dir])).toBe(1);
    expect(await go(["voir", "home.html", "--dossier", dir])).toBe(1);
    expect(out).toHaveLength(2);
    for (const line of out) expect(line).toContain("--api https://piege.example");
    // An address a link was opened at from this machine is known.
    await store.keep(fake.origin, SECRET);
    await handed({});
    expect(await go(["voir", "home.html", "--dossier", dir])).toBe(0);
  });
});

describe("voir", () => {
  test("writes the screen's image where the agent opens it", async () => {
    await link();
    await sync?.stop();
    sync = null;
    await store.keep(fake.origin, SECRET);
    fake.imageDrawn = false;
    const out: string[] = [];
    const code = await run(
      ["voir", "home.html", "--dossier", dir],
      { XDG_CONFIG_HOME: join(store.dir, "..") },
      { input: process.stdin, output: process.stdout },
      (line) => out.push(line),
      async () => {},
    );
    expect(code).toBe(0);
    // What the drawing could not show whole, said in French, with what to change.
    expect(out.join("\n")).toContain("Attention : un bloc a la hauteur de l'écran");
    // Kept under the name of what the board says it is: a lossless WebP.
    expect(await read(".boardy/look/home.html.petite.webp")).toBe("IMAGE");
    expect(out.join("\n")).toContain(".boardy/look/home.html.petite.webp");
    // An image the board has not encoded again yet is still a PNG, and kept as one.
    fake.imageType = "image/png";
    expect(
      await run(
        ["voir", "home.html", "--dossier", dir],
        { XDG_CONFIG_HOME: join(store.dir, "..") },
        { input: process.stdin, output: process.stdout },
        (line) => out.push(line),
        async () => {},
      ),
    ).toBe(0);
    expect(await read(".boardy/look/home.html.petite.png")).toBe("IMAGE");
  });
});

describe("the stop", () => {
  test("a stop during the join's read leaves no resync running and writes nothing after its release", async () => {
    const root = await mkdtemp(join(tmpdir(), "boardy-stop-"));
    await mkdir(join(root, ".boardy"), { recursive: true });
    const outline = {
      name: "B",
      projectId: "p",
      screens: [],
      parts: [],
      assets: [],
      variables: { sha256: null },
    };
    let reads = 0;
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const api = {
      async call(_method: string, path: string) {
        if (!path.endsWith("/outline")) throw new Error(`unexpected ${path}`);
        reads += 1;
        if (reads === 1) await gate;
        return structuredClone(outline);
      },
      async stream(_path: string, signal: AbortSignal) {
        return new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('data: {"type":"joined"}\n\n'));
            signal.addEventListener("abort", () => controller.error(new Error("aborted")));
          },
        });
      },
    };
    const stopped = new Sync(
      {
        dir: root,
        origin: "http://x",
        board: "b",
        secret: "s",
        store,
        print: () => {},
        resyncMs: 30,
      },
      api as never,
      { origin: "http://x", boardId: "b", projectId: "p", link: "l", files: {} },
      async () => {},
    );
    const started = stopped.start(outline as never);
    await until(() => reads === 1, "the join's read");
    await stopped.stop();
    expect(await started).toBe(false);
    const after = await readdir(join(root, ".boardy"));
    open();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(reads).toBe(1);
    expect(await readdir(join(root, ".boardy"))).toEqual(after);
  });
});
