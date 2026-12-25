import { describe, expect, it } from "bun:test";
import { DESIGN_LIMITS } from "@app/types/modules/design/limits";
import { type Now, sinceDelivery } from "../../../../src/modules/design/delivery";
import type { ObjectKey } from "../../../../src/modules/storage";
import { carriedOn } from "../../../../src/modules/versions/delivery";
import { worked } from "../../../helpers/work";

const LINK = '<link rel="stylesheet" href="variables.css">';
type Baseline = NonNullable<Parameters<typeof sinceDelivery>[0]>;

/** What a delivery tells when the sheet alone changed since, `texts` the board's files. */
function since(before: string, after: string, texts: Record<string, string>) {
  const paths = Object.keys(texts).filter((path) => !path.startsWith("parts/"));
  const parts = Object.keys(texts).filter((path) => path.startsWith("parts/"));
  const stored = (path: string) => ({
    path,
    fileKey: path as ObjectKey,
    sha256: path,
    sizeBytes: 1,
  });
  const files = parts.map(stored);
  const baseline: Baseline = {
    deliveries: [
      {
        at: "2026-12-23T10:00:00.000Z",
        by: null,
        sheet: "before",
        screens: paths.map((path) => ({
          ...stored(path),
          id: path,
          title: path,
          parts,
        })),
        parts: files,
      },
    ],
    sheets: { before },
  };
  const now: Now = {
    screens: paths.map((path) => ({
      id: path,
      pageId: "page",
      title: path,
      path,
      fileSha256: path,
      parts,
    })),
    parts: new Map(files.map(({ path, sha256 }) => [path, sha256])),
    css: after,
  };
  return sinceDelivery(baseline, now, new Map(Object.entries(texts)));
}

it("DSG-18: a screen asks for what the sheet makes of a token, in its own file or a part's", () => {
  const before = ":root{--papier:#fff;--fond:var(--papier);--page:var(--fond);--encre:#111}";
  const after = before.replace("#fff", "#000");
  const { screens, tokens } = since(before, after, {
    "a.html": `${LINK}<style>body{background:var(--page)}</style>`,
    "b.html": `${LINK}<style>body{color:var(--encre)}</style>`,
  });
  expect(screens.map(({ state, tokens: named }) => [state, named])).toEqual([
    ["changed", ["--papier"]],
    ["same", []],
  ]);
  expect(tokens).toEqual([
    { name: "--papier", theme: null, before: "#fff", after: "#000", screens: ["a.html"] },
  ]);
  const shared = since(before, after, {
    "a.html": LINK,
    "parts/pied.html": "<style>footer{color:var(--fond)}</style>",
  });
  expect(shared.screens[0]?.state).toBe("changed");
});

it("DSG-18: tells a token changed for a width or one place alone", () => {
  const sheet = (gap: string) => `:root{--gap:8px}@media (min-width: 900px){:root{--gap:${gap}}}`;
  const { screens, tokens } = since(sheet("16px"), sheet("24px"), {
    "a.html": `${LINK}<style>body{gap:var(--gap)}</style>`,
  });
  expect(screens[0]?.state).toBe("changed");
  expect(tokens).toMatchObject([{ name: "--gap", theme: null, before: "16px", after: "24px" }]);
});

it("DSG-18: reads each file once, however many screens and tokens there are", () => {
  const names = Array.from({ length: 1500 }, (_, index) => `--t${index}`);
  const sheet = (value: string) => `:root{${names.map((name) => `${name}:${value}`).join(";")}}`;
  const style = `<style>${names.map((name) => `a{color:var(${name})}`).join("")}</style>`;
  const texts = Object.fromEntries(
    Array.from({ length: 60 }, (_, index) => [`s${index}.html`, LINK + style]),
  );
  const { answer, work } = worked(() => since(sheet("#111"), sheet("#222"), texts));
  expect(answer.screens[59]?.state).toBe("changed");
  expect(work).toBeLessThan(2500);
});

it("DSG-18: tells the first tokens and counts the others, whatever the board and the sheet hold", () => {
  const many = (count: number) => Array.from({ length: count }, (_, at) => at.toString(36));
  const names = many(14_000).map((at) => `--t${at}`);
  const sheet = (value: string) =>
    `:root{${names.map((name) => `${name}:${value};`).join("")}--all:${names.join(" ")}}`;
  const files = (kind: string) => many(150).map((at) => `${kind}${at}.html`);
  const texts = Object.fromEntries([
    ...files("parts/p").map((path) => [path, "<p style='color:var(--all)'>"]),
    ...files("s").map((path) => [path, "<p>"]),
    ["last.html", `<p style='color:var(${names.at(-1)})'>`],
  ]);
  const { answer: told, work } = worked(() => since(sheet("0"), sheet("1"), texts));
  expect(work).toBeLessThan(4000);
  expect(JSON.stringify(told).length).toBeLessThan(10_000_000);
  expect([told.tokens.length, told.moreTokens]).toEqual([
    DESIGN_LIMITS.told,
    names.length - DESIGN_LIMITS.told,
  ]);
  expect(told.screens.every(({ state }) => state === "changed")).toBe(true);
});

it("DSG-18: a screen changed by a token counted among the others names it all the same", () => {
  const names = Array.from({ length: DESIGN_LIMITS.told + 50 }, (_, at) => `--t${at}`);
  const sheet = (value: string) => `:root{${names.map((name) => `${name}:${value};`).join("")}}`;
  const { screens, tokens } = since(sheet("0"), sheet("1"), {
    "a.html": `<p style='color:var(${names.at(-1)})'>`,
    "b.html": "<p>",
  });
  expect(tokens.map(({ name }) => name)).toEqual(names.slice(0, DESIGN_LIMITS.told));
  expect(screens.map(({ state, tokens: named }) => [state, named])).toEqual([
    ["changed", [names.at(-1) ?? ""]],
    ["same", []],
  ]);
});

/** As many screens as sheets, each delivered with its own, the oldest first; then the board as it stands. */
function sinceEach(sheets: readonly string[], css: string, html: string, files = sheets.length) {
  const rows = Array.from({ length: files }, (_, at) => `s${at}.html`);
  let baseline: Baseline | null = null;
  for (const [at, text] of sheets.entries()) {
    const path = rows[at] ?? "";
    baseline = carriedOn(baseline, {
      at: "2026-12-23T10:00:00.000Z",
      by: null,
      sheet: { sha256: path, text },
      parts: [],
      screens: [
        { id: path, title: path, path, fileKey: path as ObjectKey, sha256: "a", parts: [] },
      ],
    });
  }
  const screens = rows.map((path) => ({
    id: path,
    pageId: "p",
    title: path,
    path,
    fileSha256: "a",
    parts: [],
  }));
  return sinceDelivery(
    baseline,
    { screens, parts: new Map(), css },
    new Map(rows.map((path) => [path, html])),
  );
}

describe("DSG-18: how many tokens changed, past those told", () => {
  const names = (count: number) => Array.from({ length: count }, (_, at) => `--t${at}`);
  const under = (selector: string, all: readonly string[], value: string) =>
    `${selector}{${all.map((name) => `${name}:${value};`).join("")}}`;
  const all = names(DESIGN_LIMITS.told + 50);
  const html = all.map((name) => `<p style="color:var(${name})">`).join("");
  const countsOf = ({ screens }: ReturnType<typeof sinceDelivery>) =>
    screens.map(({ tokens, moreTokens }) => tokens.length + moreTokens);

  it("a screen counts each it shows, told or not", () => {
    const told = sinceEach([under(":root", all, "0")], under(":root", all, "1"), html);
    expect(countsOf(told)).toEqual([all.length]);
    expect(told.screens[0]?.tokens).toEqual(all.slice(0, DESIGN_LIMITS.toldIn));
  });

  it("each of two delivered with sheets of their own counts as many", () => {
    const sheets = ["0", "1"].map((value) => under(":root", all, value));
    expect(countsOf(sinceEach(sheets, under(":root", all, "2"), html))).toEqual([
      all.length,
      all.length,
    ]);
  });

  it("one told under a theme is not among the others for another", () => {
    const some = all.slice(0, 100);
    const themed = (value: string) =>
      [":root", "[data-theme=a]", "[data-theme=b]"].map((at) => under(at, some, value)).join("");
    const { tokens, moreTokens } = sinceEach([themed("0")], themed("1"), html);
    expect(tokens).toHaveLength(DESIGN_LIMITS.told);
    expect(new Set(tokens.map(({ name }) => name)).size + moreTokens).toBe(some.length);
  });
});

/** One screen that names a token, on a board whose sheet alone changed. */
const alone = (before: string, after: string, html = "<p style='color:var(--ink)'>") =>
  since(before, after, { "a.html": html }).screens[0];

it("DSG-18: tells a value changed under one theme of a block that says more than are read", () => {
  const many = Array.from({ length: DESIGN_LIMITS.themesAtOnce }, (_, at) => `[data-theme=t${at}]`);
  const sheet = (themes: readonly string[]) => `:root{--ink:#000}${themes.join()}{--ink:#fff}`;
  expect(alone(sheet([...many, "[data-theme=dark]"]), sheet(many))?.state).toBe("changed");
});

describe("a delivery written to be slow to tell, or too long to answer", () => {
  /** What it takes and what it answers, both bounded whatever the board holds. */
  const told = (run: () => ReturnType<typeof sinceDelivery>) => {
    Bun.gc(true);
    const before = process.memoryUsage().rss;
    const { answer, work } = worked(run);
    expect(work).toBeLessThan(4000);
    expect(process.memoryUsage().rss - before).toBeLessThan(400_000_000);
    expect(JSON.stringify(answer).length).toBeLessThan(10_000_000);
    return answer;
  };
  const themes = Array.from(
    { length: DESIGN_LIMITS.themesAtOnce },
    (_, at) => `[data-theme=t${at}]`,
  );
  const listed = (count: number, value: string) =>
    `${themes.join()}{${Array.from({ length: count }, (_, at) => `--t${at.toString(36)}:${value};`).join("")}}`;

  it("as many tokens as a sheet holds, each under every theme a block says", () => {
    const { tokens, moreTokens } = told(() =>
      since(listed(28_000, "0"), listed(28_000, "1"), { "a.html": "<p>" }),
    );
    expect(tokens).toHaveLength(DESIGN_LIMITS.told);
    expect(moreTokens).toBeGreaterThan(27_900);
  });

  it("a selector as long as the sheet, for as many tokens", () => {
    const sheet = (value: string) =>
      `.${"a".repeat(120_000)}{${Array.from({ length: 14_000 }, (_, at) => `--t${at.toString(36)}:${value};`).join("")}}`;
    const { tokens } = told(() => since(sheet("0"), sheet("1"), { "a.html": "<p>" }));
    expect(tokens).toHaveLength(DESIGN_LIMITS.told);
  });

  it("a name and a value as long as the sheet, under every theme a block says, on many screens", () => {
    const name = `--${"n".repeat(100_000)}`;
    const sheet = (sign: string) => `${themes.join()}{${name}:${sign.repeat(100_000)}}`;
    const html = `<p style="color:var(${name})">`;
    const files = Array.from({ length: 200 }, (_, at) => [`s${at}.html`, html]);
    const { screens } = told(() => since(sheet("a"), sheet("b"), Object.fromEntries(files)));
    expect(screens.every(({ state }) => state === "changed")).toBe(true);
  });

  it("very many parts, on very many screens", () => {
    const parts = Array.from({ length: 1000 }, (_, at) => `parts/p${at}.html`);
    const rows = Array.from({ length: 5000 }, (_, at) => `s${at}.html`);
    const stored = (path: string) => ({
      path,
      fileKey: path as ObjectKey,
      sha256: "a",
      sizeBytes: 1,
    });
    const baseline: Baseline = {
      deliveries: [
        {
          at: "2026-12-23T10:00:00.000Z",
          by: null,
          sheet: null,
          parts: parts.map(stored),
          screens: rows.map((path) => ({ ...stored(path), id: path, title: path, parts })),
        },
      ],
      sheets: {},
    };
    const now: Now = {
      screens: rows.map((path) => ({
        id: path,
        pageId: "p",
        title: path,
        path,
        fileSha256: "a",
        parts,
      })),
      parts: new Map(parts.map((path) => [path, "b"])),
      css: "",
    };
    const { screens, components, moreComponents } = told(() => sinceDelivery(baseline, now, null));
    expect(screens.at(-1)).toMatchObject({
      state: "changed",
      moreParts: 1000 - DESIGN_LIMITS.toldIn,
    });
    expect([components.length, moreComponents]).toEqual([
      DESIGN_LIMITS.told,
      1000 - DESIGN_LIMITS.told,
    ]);
    expect(components[0]).toMatchObject({
      screens: rows.slice(0, DESIGN_LIMITS.toldIn),
      moreScreens: 4980,
    });
  });

  /** As many sheets as a baseline keeps, each unlike the others by what it says of no token. */
  const spelled = (css: string) => Array.from({ length: 79 }, (_, at) => `${css}/*${at}*/`);

  it("very many sheets worth the same for all that very many screens show", () => {
    const names = Array.from({ length: 3000 }, (_, at) => `--t${at.toString(36)}`);
    const css = `:root{${names.map((name, at) => `${name}:var(${names[at + 1] ?? "--z"});`).join("")}}`;
    const { screens } = told(() =>
      sinceEach(spelled(css), css, '<p style="color:var(--t0)">', DESIGN_LIMITS.files),
    );
    expect(screens.filter(({ state }) => state === "same").length).toBeGreaterThan(70);
  });

  it("very many sheets, each of as many themes as one says at once", () => {
    const css = listed(6000, "0");
    const { tokens } = told(() => sinceEach(spelled(css), css, "<p>"));
    expect(tokens).toEqual([]);
  });

  it("very many small sheets, each unlike the board's", () => {
    let baseline: Baseline | null = null;
    const rows = Array.from({ length: 1000 }, (_, at) => `s${at}.html`);
    for (const path of rows)
      baseline = carriedOn(baseline, {
        at: "2026-12-23T10:00:00.000Z",
        by: null,
        sheet: { sha256: path, text: `:root{--a:"${path}"}` },
        parts: [],
        screens: [
          { id: path, title: path, path, fileKey: path as ObjectKey, sha256: "a", parts: [] },
        ],
      });
    const now: Now = {
      screens: rows.map((path) => ({
        id: path,
        pageId: "p",
        title: path,
        path,
        fileSha256: "a",
        parts: [],
      })),
      parts: new Map(),
      css: `:root{${Array.from({ length: 28_000 }, (_, at) => `--t${at.toString(36)}:0;`).join("")}}`,
    };
    const texts = new Map(rows.map((path) => [path, "<p>"]));
    expect(told(() => sinceDelivery(baseline, now, texts)).moreTokens).toBeGreaterThan(27_000);
  });
});
