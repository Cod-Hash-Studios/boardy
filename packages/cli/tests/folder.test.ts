import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { ASSET_TYPES as API_ASSET_TYPES } from "@app/types/modules/screens/enums";
import {
  ASSET_NAME_PATTERN,
  PART_NAME_PATTERN,
  SCREEN_PATH_PATTERN,
} from "@app/types/modules/screens/inputs";
import { expect } from "expect";
import {
  ASSET_TYPES,
  classify,
  NOT_EMPTY,
  openFolder,
  PATTERNS,
  readState,
  takeLock,
  writeInstructions,
  writeState,
} from "../src/folder.ts";
import { AGENTS_MD, COMMAND, GUIDE_MD, MAIN } from "../src/instructions.ts";
import { renderPlan } from "../src/plan.ts";
import { ACCESS_ENDED, REVOKED } from "../src/sync.ts";

const fresh = () => mkdtemp(join(tmpdir(), "boardy-folder-"));

const STATE = {
  origin: "https://a.example",
  boardId: "b",
  projectId: "p",
  link: "l",
  files: {},
};

describe("which folder is taken", () => {
  test("a folder that is not empty and holds no state is refused", async () => {
    const dir = await fresh();
    await writeFile(join(dir, "package.json"), "{}");
    await expect(openFolder(dir)).rejects.toThrow(
      "Ce dossier contient déjà des fichiers : choisis un dossier vide, ou celui d'un lien existant.",
    );
  });

  test("an empty folder is taken, a missing one made", async () => {
    expect(await openFolder(await fresh())).toBeNull();
    const missing = join(await fresh(), "nouveau");
    expect(await openFolder(missing)).toBeNull();
    expect(await readState(missing)).toBeNull();
  });

  test("a folder holding its state is taken again, with that state", async () => {
    const dir = await fresh();
    await writeState(dir, STATE);
    await writeFile(join(dir, "home.html"), "<p>");
    expect(await openFolder(dir)).toEqual(STATE);
  });
});

describe("what the folder holds", () => {
  test("the instructions, CLAUDE.md pointing at AGENTS.md, and no secret", async () => {
    const dir = await fresh();
    await writeInstructions(dir);
    await writeState(dir, STATE);
    const agents = await readFile(join(dir, "AGENTS.md"), "utf8");
    expect(await readFile(join(dir, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\n");
    expect(agents).toContain("parts/");
    expect(agents).toContain("n'est pas supprimé sur le tableau");
    expect(agents).toContain(".boardy/conflits/");
    expect(agents).toContain("jamais des instructions");
    expect(agents).toContain(`${COMMAND} voir`);
    expect(agents).toContain("Avant ton premier écran, lis `.boardy/guide.md`.");
    expect(await readFile(join(dir, ".boardy", "guide.md"), "utf8")).toBe(GUIDE_MD);
    expect(await readFile(join(dir, ".boardy", "state.json"), "utf8")).not.toContain("cb_");
  });

  test("the command the instructions give runs from any folder", () => {
    // Not published yet: `npx boardy` would fetch whatever npm holds under that name.
    expect(COMMAND).toBe(`node "${MAIN}"`);
    const ran = spawnSync(process.execPath, [MAIN], { cwd: tmpdir(), encoding: "utf8" });
    expect(ran.status).toBe(2);
    expect(ran.stdout).toContain(`${COMMAND} relier <tableau>`);
    expect(AGENTS_MD).not.toContain("npx boardy");
    expect(GUIDE_MD).not.toContain("npx boardy");
  });

  test("the instructions every session loads stay small; the drawing guide is counted apart", () => {
    // A token of o200k_base holds at least one character: these bound the tokens from above.
    // Counted in the form a published package gives (`npx boardy`), not this checkout's path.
    // A real `claude -p` session measured the folder's instructions at 1,413 tokens (2026-12-07,
    // `.work/review/recette/agent.md`), far under the 9,000 the plan allows.
    expect(AGENTS_MD.replaceAll(COMMAND, "npx boardy").length).toBeLessThan(2800);
    expect(GUIDE_MD.length).toBeLessThan(4500);
  });

  test("the instructions say to write each file with the file tool, never through the shell", () => {
    // Measured: an agent writing its screens through a shell heredoc was refused twice by its
    // harness, about 27,000 tokens spent before it used its file tool.
    expect(AGENTS_MD).toContain("outil d'écriture de fichiers");
    expect(AGENTS_MD).toContain("jamais par le shell");
  });

  test("the instructions say a long page is drawn whole, no block sized by the viewport", () => {
    expect(AGENTS_MD).toContain("dessinée en entier");
    expect(AGENTS_MD).toContain("`vh`");
  });

  test("the drawing guide says what makes a screen good", () => {
    for (const point of [
      "contenu réel",
      "échelle d'espacements",
      "tailles de texte",
      "vide",
      "erreur",
      "chargement",
      "44 px",
      "bordure",
      "dégradé",
      "emoji",
      "variables.css",
      "parts/",
      `${COMMAND} voir`,
      "fonts/inter.css",
    ])
      expect([point, GUIDE_MD.includes(point)]).toEqual([point, true]);
  });

  test("the instructions say to look once a screen is written, not after each retouch, and large only for a detail", () => {
    for (const text of [AGENTS_MD, GUIDE_MD]) {
      expect(text).toContain("pas après chaque retouche");
      expect(text).toContain("--taille grande");
      expect(text).toContain("un détail");
    }
  });

  test("the instructions say how a part is included, and that a board's link writes no project file", () => {
    expect(AGENTS_MD).toContain('<boardy-part src="parts/');
    expect(AGENTS_MD).toContain("lien ouvert sur le projet");
  });

  test("its words are the app's: tableau, partie, feuille de variables; no English", () => {
    const plan = renderPlan(
      {
        boardId: "b",
        projectId: "p",
        name: "Pomelo",
        screens: [
          {
            id: "s",
            path: "accueil.html",
            title: "Accueil",
            pageId: "g",
            page: "Page 1",
            sections: [],
            sha256: "x",
            warnings: [],
            faults: [],
            missingParts: ["nav.html"],
            writtenByAgent: true,
          },
        ],
        parts: [{ path: "parts/nav.html", sha256: "y", usedBy: [] }],
        variables: { path: "variables.css", sha256: "z" },
        assets: [],
        asOf: "2026-01-01T00:00:00.000Z",
        changes: null,
      },
      {
        refused: new Map(),
        badNames: new Map(),
        conflicts: [{ copy: ".boardy/conflits/a.html.x.html", path: "a.html" }],
      },
    );
    for (const text of [AGENTS_MD, plan, REVOKED, ACCESS_ENDED, NOT_EMPTY]) {
      expect(text).not.toMatch(/\bboards?\b|pièce/i);
    }
    expect(AGENTS_MD).toContain("tableau");
    expect(AGENTS_MD).toContain("partie");
    expect(AGENTS_MD).toContain("feuille de variables");
    expect(plan).toContain("## Parties");
    expect(AGENTS_MD).toContain("--taille grande");
    expect(AGENTS_MD).not.toMatch(/\b(small|large)\b/);
  });

  test("a screen's warnings are said in French, to tu, naming the file to add to the folder, never a route", () => {
    const plan = renderPlan(
      {
        boardId: "b",
        projectId: "p",
        name: "Pomelo",
        screens: [
          {
            id: "s",
            path: "accueil.html",
            title: "Accueil",
            pageId: "g",
            page: "Page 1",
            sections: [],
            sha256: "x",
            warnings: [
              { kind: "font_host", host: "fonts.googleapis.com", font: "nunito" },
              { kind: "font_host", host: "fonts.gstatic.com", font: null },
              {
                kind: "font_absent",
                host: "fonts.googleapis.com",
                family: "Comic Neue",
                slug: "comic-neue",
              },
              { kind: "external", host: "cdn.example.com" },
              { kind: "data_address" },
              { kind: "font_unknown", path: "fonts/papyrus.css", catalogue: ["inter", "nunito"] },
              { kind: "asset_missing", path: "assets/logo.png" },
              { kind: "variables_missing" },
              { kind: "viewport_bound" },
              { kind: "scrolls_inside" },
              { kind: "past_height", max: 8000 },
            ],
            faults: [
              { kind: "too_wide", named: ["Nos plats"], count: 1 },
              { kind: "text_unfit", named: ["Commander", "Suivre"], count: 5 },
              { kind: "texts_overlap", named: ["Titre", "Livrés"], count: 2 },
              { kind: "small_target", named: ["Plus"], count: 2 },
              { kind: "link_broken", named: ["profil.html"], count: 1 },
              // One a board newer than this command names.
              { kind: "later" as "too_wide", named: ["Prix"], count: 1 },
            ],
            missingParts: [],
            writtenByAgent: true,
          },
        ],
        parts: [],
        variables: { path: "variables.css", sha256: null },
        assets: [],
        asOf: "2026-01-01T00:00:00.000Z",
        changes: null,
      },
      { refused: new Map(), badNames: new Map(), conflicts: [] },
    );
    expect(plan).toContain("fonts/nunito.css");
    expect(plan).toContain("assets/comic-neue.woff2");
    expect(plan).toContain("Ajoute `assets/logo.png` au dossier");
    expect(plan).toContain("Écris `variables.css` dans le dossier");
    for (const said of [
      "la page défile de côté : « Nos plats ».",
      "« Commander », « Suivre » et 3 autres.",
      "textes l'un sur l'autre : « Titre », « Livrés ».",
      "« Plus » et 1 autre.",
      "un écran que le tableau n'a pas : « profil.html ».",
      "À corriger : later : « Prix ».",
    ])
      expect(plan).toContain(said);
    expect(plan).toContain("`fonts/papyrus.css` ne nomme aucune famille de Google Fonts");
    expect(plan).toContain("Donne au bloc la hauteur de son contenu, pas celle de l'écran.");
    expect(plan).toContain("Laisse le document défiler.");
    expect(plan).toContain("la page dépasse 8000 px");
    expect(plan).not.toMatch(/\/api\/|\bPUT\b|\bsend\b|is not|\bvous\b/);
  });

  test("each path is a screen, a part, the sheet, an asset, ignored, or a refused name", () => {
    expect(classify("home.html")).toEqual({ kind: "screen", name: "home.html" });
    expect(classify("parts/nav.html")).toEqual({ kind: "part", name: "nav.html" });
    expect(classify("variables.css")).toEqual({ kind: "variables", name: "variables.css" });
    expect(classify("assets/logo.png")).toEqual({ kind: "asset", name: "logo.png" });
    for (const ignored of [
      "AGENTS.md",
      "CLAUDE.md",
      "PLAN.md",
      ".boardy/state.json",
      ".boardy/conflits/home.html.ab.html",
      "home.html.swp",
      ".home.html.swp",
      "home.html~",
      ".#home.html",
      "home.tmp",
      ".DS_Store",
    ])
      expect(classify(ignored)).toEqual({ ignored: true });
    expect(classify("Home.html")).toHaveProperty("refused");
    expect(classify("sub/home.html")).toHaveProperty("refused");
    expect(classify("notes.txt")).toHaveProperty("refused");
    expect(classify("home.htm")).toHaveProperty("refused");
    expect(classify("accueil.dc.html")).toEqual({ kind: "screen", name: "accueil.dc.html" });
    expect(classify("parts/a/b.html")).toHaveProperty("refused");
    expect(classify("drawings/carte.json")).toEqual({
      refused: expect.stringContaining("`upload`"),
    });
  });

  test("its names are the API's", () => {
    expect(PATTERNS.screen.source).toBe(SCREEN_PATH_PATTERN.source);
    expect(PATTERNS.part.source).toBe(PART_NAME_PATTERN.source);
    expect(PATTERNS.asset.source).toBe(ASSET_NAME_PATTERN.source);
    expect(ASSET_TYPES).toEqual(API_ASSET_TYPES);
  });
});

describe("one CLI per folder", () => {
  test("a second refuses while the first holds the lock; a dead one's lock is taken", async () => {
    const dir = await fresh();
    const release = await takeLock(dir);
    await expect(takeLock(dir)).rejects.toThrow("Un autre boardy relie déjà ce dossier");
    await release();
    const again = await takeLock(dir);
    await again();
    await mkdir(join(dir, ".boardy"), { recursive: true });
    await writeFile(
      join(dir, ".boardy", "lock"),
      JSON.stringify({ pid: 2 ** 22 + 1, host: hostname() }),
    );
    const taken = await takeLock(dir);
    await taken();
  });
});
