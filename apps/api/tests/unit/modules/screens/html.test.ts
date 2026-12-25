import { describe, expect, it } from "bun:test";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import {
  besideOf,
  fontsNamed,
  warningsOf,
  withLinkScript,
  withOwnFonts,
} from "../../../../src/modules/screens/html";
import {
  includesWithin,
  PAGE_BOUNDS,
  partsOf,
  resolveParts,
} from "../../../../src/modules/screens/parts";
import {
  packagedDocument,
  packagedSheet,
  servedPage,
} from "../../../../src/modules/screens/placeholders";
import { inState } from "../../../../src/modules/screens/states";
import { worked } from "../../../helpers/work";

const NAV = "<nav>Accueil</nav>";
const parts = new Map([["parts/nav.html", NAV]]);
const nav = `<boardy-part src="parts/nav.html">${NAV}</boardy-part>`;

describe("a screen's includes", () => {
  it.each([
    ['<boardy-part src="parts/nav.html"></boardy-part>', nav],
    ["<boardy-part class='a' src = 'parts/nav.html' id=b >\n</boardy-part >", nav],
    ['<BOARDY-PART src="parts/nav.html"/>', nav],
    ['<boardy-part src="parts/nav.html">Kept', `${nav}Kept`],
    [
      '<boardy-part src="parts/none.html"/>',
      '<boardy-part data-missing="parts/none.html"></boardy-part>',
    ],
    ['<boardy-part data-src="x" src="parts/nav.html"/>', nav],
  ])("%s is resolved", (written, served) => {
    expect(resolveParts(`<p>a</p>${written}<p>b</p>`, parts)).toBe(`<p>a</p>${served}<p>b</p>`);
  });

  it.each([
    '<boardy-part src="other/nav.html"/>',
    "<boardy-part src=\"parts/nav.html'/>",
    '<boardy-part src="parts/nav.html"',
    '<boardy-part><i src="parts/nav.html"></i>',
  ])("%s is left as written", (written) => {
    expect(resolveParts(written, parts)).toBe(written);
    expect(partsOf(written)).toEqual([]);
  });

  it("names each part once, in order", () => {
    const html = ["b", "a", "b"].map((n) => `<boardy-part src="parts/${n}.html"/>`).join("");
    expect(partsOf(html)).toEqual(["parts/b.html", "parts/a.html"]);
  });

  it("stop at the page's size: the rest is left out, and the page says it once", () => {
    const heavy = "x".repeat(SCREEN_LIMITS.partBytes);
    const html = '<boardy-part src="parts/a.html"/>'.repeat(900);
    const served = resolveParts(html, new Map([["parts/a.html", heavy]]));
    // 15 parts of 512 KB fit 8 MB.
    expect(served.split(heavy).length - 1).toBe(15);
    expect(served.length).toBeLessThan(PAGE_BOUNDS.bytes + 200_000);
    expect(served.split("the parts from here on are left out").length - 1).toBe(1);
  });

  it("stop at their number, and count what a page weighs before it is built", () => {
    const html = '<boardy-part src="parts/nav.html"/>'.repeat(PAGE_BOUNDS.includes + 1);
    expect(resolveParts(html, parts).split(NAV).length - 1).toBe(PAGE_BOUNDS.includes);
    expect(includesWithin(html, () => 0)).toMatchObject({ fitting: 1000, past: true });
    // A part's size is asked, never its text.
    expect(
      includesWithin('<boardy-part src="parts/a.html"/>'.repeat(20), () => 512_000),
    ).toMatchObject({ fitting: 15, past: true });
  });
});

describe("the addresses a page names", () => {
  it.each([
    ['<link rel=stylesheet href="fonts/inter.css">', ["fonts/inter.css"]],
    ['<link rel="x" <link href="fonts/inter.css">', ["fonts/inter.css"]],
    ['<link href="" href="fonts/inter.css">', ["fonts/inter.css"]],
    ["<style>a{src:url( 'fonts/a.woff2' )}</style>", ["fonts/a.woff2"]],
    ["<style>a{src:url(x y url('fonts/a.woff2')}</style>", ["fonts/a.woff2"]],
    ['<style>@import "fonts/b.css";</style>', ["fonts/b.css"]],
    ['<img alt="a" src="fonts/c.png">', ["fonts/c.png"]],
    ['<link rel="stylesheet"><a href="fonts/no.css">', []],
    ["<style>a{src:url(fonts/no.css", []],
  ])("%s", (html, fonts) => {
    expect(besideOf(html).fonts).toEqual(fonts);
  });

  it("serves a Google Fonts sheet as its own, wherever its rule ends", () => {
    const google = "https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;700";
    const own = '@import url("fonts/dm-sans.css");';
    expect(withOwnFonts(`<link href="${google}&display=swap" rel="stylesheet"><p>`)).toBe(
      '<link rel="stylesheet" href="fonts/dm-sans.css"><p>',
    );
    expect(withOwnFonts(`@import url('${google}');a{}`)).toBe(`${own}a{}`);
    expect(withOwnFonts(`@import "${google}" screen;a{}`)).toBe(`${own}a{}`);
    expect(withOwnFonts(`@import url(${google})`)).toStartWith(own);
    expect(withOwnFonts('<link href="fonts/inter.css"><p>')).toBe(
      '<link href="fonts/inter.css"><p>',
    );
  });
});

describe("the pointers of a screen", () => {
  it("are the product's where its styles name the system's, and nothing else of it changes", () => {
    const drawn = "cursor:var(--boardy-pointer,pointer)";
    const served = (html: string) => withLinkScript(html).slice(0, html.length + 200);
    const script = `<script>for(;i<n;i++) el.style = { cursor: pointer }</script>`;
    const words = "<pre>.a { cursor: pointer; }</pre>";
    expect(served(`<style>.a{cursor: pointer}.b{cursor:url(a.png),pointer}</style>`)).toStartWith(
      `<style>.a{${drawn}}.b{cursor:url(a.png),pointer}</style>`,
    );
    expect(served(`${script}${words}<i style='CURSOR:Pointer !important'>a</i>`)).toStartWith(
      `${script}${words}<i style='${drawn} !important'>a</i>`,
    );
  });
});

describe("a page written to be slow to read", () => {
  const sheet = "https://fonts.googleapis.com/css2?family=A";
  const none = new Set<string>();
  const readers: Record<string, (text: string) => unknown> = {
    partsOf,
    fontsNamed,
    withOwnFonts,
    warningsOf: (text) => warningsOf(text, none, false, none),
    withLinkScript,
    packagedDocument,
    packagedSheet: (text) => packagedSheet(text, "variables.css"),
    inState,
    servedPage: (text) => servedPage(text, new Map(), "0"),
  };
  const openings: Record<string, string> = {
    "a link left open": "<link ",
    "an image left open": "<img ",
    "a frame left open": "<iframe ",
    "an include left open": "<boardy-part ",
    "an include with no end": '<boardy-part src="parts/a.html" ',
    "an address left open": "url(",
    "an address of spaces": "url(      ",
    "an address closed by nothing": "url(a url('b ",
    "a Google sheet with no end": `<link href="${sheet}" `,
    "a Google import with no end": `@import "${sheet}" `,
    "two quotes with nothing between": '<link href="" ',
    "a style left open": "<style ",
    "a pointer of spaces": "<i cursor:      ",
    "a head left open": "<head data-cb-when ",
    "a doctype left open": "<!doctype data-cb-when ",
    "a state left open": 'data-cb-when="',
  };
  const elapsed = (read: (text: string) => unknown, text: string) => worked(() => read(text)).work;

  for (const [what, opening] of Object.entries(openings)) {
    it(`takes a time that grows as its size: ${what}`, () => {
      const of = (bytes: number) => opening.repeat(Math.ceil(bytes / opening.length));
      for (const [name, read] of Object.entries(readers)) {
        elapsed(read, of(50_000));
        const small = Math.min(...[1, 2, 3].map(() => elapsed(read, of(100_000))));
        // Twice, as a pause of the process may fall in one.
        const large = Math.min(...[1, 2].map(() => elapsed(read, of(1_600_000))));
        // Sixteen times the text: 256 times the time when each opening reads the rest again.
        expect({ name, linear: large < 100 * Math.max(small, 1) }).toEqual({ name, linear: true });
      }
    });
  }
});
