import { describe, expect, it } from "bun:test";
import {
  FILE_PLACEHOLDER,
  packagedDocument,
  packagedSheet,
  placeholderOf,
} from "../../../../src/modules/screens/placeholders";

/**
 * A screen's package: each file of the board's own origin its
 * page names is replaced by a placeholder carrying the file's path, never its content, so the
 * document depends on the screen and its parts alone, and the shell resolves each placeholder to
 * the bytes kept on the machine or to the signed address of the moment.
 */
const named = (path: string) => `${FILE_PLACEHOLDER}${encodeURIComponent(path)}`;

describe("a screen's document with its own files as placeholders", () => {
  it("names each file of its own origin by its path, wherever the page loads it", () => {
    const page = [
      '<link rel="stylesheet" href="variables.css">',
      '<link rel="stylesheet" href="./fonts/inter.css?x=1">',
      '<img src="assets/logo.png" srcset="assets/logo.png 1x, assets/logo@2x.png 2x">',
      '<video poster="assets/cover.webp" src="assets/clip.mp4"></video>',
      "<div style=\"background:url('assets/bg.svg#a')\"></div>",
      '<style>@import "fonts/dm-sans.css"; .x{background:url(files/0b6c.png)}</style>',
    ].join("");
    const { html, names } = packagedDocument(page);
    expect(html).toContain(`href="${named("variables.css")}"`);
    expect(html).toContain(`href="${named("fonts/inter.css")}"`);
    expect(html).toContain(`src="${named("assets/logo.png")}"`);
    expect(html).toContain(
      `srcset="${named("assets/logo.png")} 1x, ${named("assets/logo@2x.png")} 2x"`,
    );
    expect(html).toContain(`poster="${named("assets/cover.webp")}"`);
    expect(html).toContain(`src="${named("assets/clip.mp4")}"`);
    // A fragment stays: it names a part of the file, not another file.
    expect(html).toContain(`url('${named("assets/bg.svg")}#a')`);
    expect(html).toContain(`@import "${named("fonts/dm-sans.css")}"`);
    expect(html).toContain(`url(${named("files/0b6c.png")})`);
    expect(new Set(names)).toEqual(
      new Set([
        "variables.css",
        "fonts/inter.css",
        "assets/logo.png",
        "assets/logo@2x.png",
        "assets/cover.webp",
        "assets/clip.mp4",
        "assets/bg.svg",
        "fonts/dm-sans.css",
        "files/0b6c.png",
      ]),
    );
  });

  it("leaves what another site, the page itself or an inline file names as it was written", () => {
    const page = [
      '<img src="https://cdn.example.com/a.png">',
      '<img src="//cdn.example.com/b.png">',
      '<img src="data:image/png;base64,AAAA">',
      '<a href="panier.html">Panier</a>',
      '<link rel="icon" href="/favicon.ico">',
      '<svg><use href="#icon"></use></svg>',
    ].join("");
    expect(packagedDocument(page)).toEqual({ html: page, names: [] });
  });

  it("writes a placeholder no `)`, quote or space of the page ends early", () => {
    expect(placeholderOf("assets/it's (1).png")).toMatch(/^boardy-file:[A-Za-z0-9%._~-]+$/);
    const { html } = packagedDocument('<div style="background:url(assets/a_b-1.png)"></div>');
    expect(html).toBe(`<div style="background:url(${placeholderOf("assets/a_b-1.png")})"></div>`);
  });
});

describe("a sheet of the package", () => {
  it("names its files by their path from the board's root, as its page would load them", () => {
    const sheet =
      '@import url("weights.css");@font-face{font-family:Inter;src:url(inter/400.woff2) format("woff2")}' +
      ".a{background:url('../assets/bg.png')}.b{background:url(https://x.example/y.png)}";
    const { css, names } = packagedSheet(sheet, "fonts/inter.css");
    expect(names).toEqual(["fonts/weights.css", "fonts/inter/400.woff2", "assets/bg.png"]);
    expect(css).toContain(`@import url("${named("fonts/weights.css")}")`);
    expect(css).toContain(`src:url(${named("fonts/inter/400.woff2")}) format("woff2")`);
    expect(css).toContain(`url('${named("assets/bg.png")}')`);
    expect(css).toContain("url(https://x.example/y.png)");
  });

  it("never names a path above the board's root", () => {
    const { css, names } = packagedSheet(".a{background:url(../../x.png)}", "variables.css");
    expect(names).toEqual([]);
    expect(css).toBe(".a{background:url(../../x.png)}");
  });
});
