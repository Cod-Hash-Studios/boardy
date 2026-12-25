import { describe, expect, it } from "bun:test";
import {
  type FontDoor,
  fontsourceFamily,
  fontsourceFile,
} from "../../../src/integrations/fontsource";

/** `integrations/fontsource`: a family outside the vendored catalogue, read from its package. */

const text = (value: string) => new TextEncoder().encode(value);
const WOFF2 = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0, 1, 2, 3]);

const face = (file: string, weight: string, style = "normal", family = "Onest Variable") =>
  `/* ${file} */\n@font-face {\n  font-family: '${family}';\n  font-style: ${style};\n  font-display: swap;\n  font-weight: ${weight};\n  src: url(./files/${file}.woff2) format('woff2-variations'), url(./files/${file}.woff) format('woff');\n  unicode-range: U+0000-00FF,U+0131;\n}\n`;

const metadata = (over: Record<string, unknown>) =>
  text(
    JSON.stringify({
      id: "onest",
      family: "Onest",
      weights: [400, 700],
      styles: ["normal"],
      variable: { wght: { default: "400", min: "100", max: "900", step: "1" } },
      license: { type: "OFL-1.1" },
      ...over,
    }),
  );

/** The packages' host: what each path answers, and what was asked of it. */
function host(pages: Record<string, Uint8Array | number>) {
  const asked: string[] = [];
  const door: FontDoor = {
    get: async (path) => {
      asked.push(path);
      const page = pages[path];
      if (typeof page === "number") return { status: page, bytes: new Uint8Array() };
      return page ? { status: 200, bytes: page } : { status: 404, bytes: new Uint8Array() };
    },
  };
  return { door, asked };
}

describe("a family", () => {
  it("a variable one is one file a style, named as a screen writes it and beside its sheet", async () => {
    const { door, asked } = host({
      "@fontsource/onest@5/metadata.json": metadata({ styles: ["italic", "normal"] }),
      "@fontsource-variable/onest@5/index.css": text(
        `${face("onest-cyrillic-wght-normal", "100 900")}${face("onest-latin-wght-normal", "100 900")}`,
      ),
      "@fontsource-variable/onest@5/wght-italic.css": text(
        face("onest-latin-wght-italic", "100 900", "italic"),
      ),
    });
    const found = await fontsourceFamily("onest", door);
    expect(found.kind).toBe("family");
    if (found.kind !== "family") return;
    expect(found.family).toBe("Onest");
    expect(found.files).toEqual([
      "onest-cyrillic-wght-normal.woff2",
      "onest-latin-wght-italic.woff2",
      "onest-latin-wght-normal.woff2",
    ]);
    expect(found.css).toContain(
      "@font-face{font-family:'Onest';font-style:normal;font-display:swap;font-weight:100 900;src:url(onest/onest-latin-wght-normal.woff2) format('woff2');unicode-range:U+0000-00FF,U+0131}",
    );
    expect(found.css).toContain("font-style:italic");
    expect(found.css).not.toContain("Variable");
    expect(found.css).not.toContain("./files");
    expect(asked).toEqual([
      "@fontsource/onest@5/metadata.json",
      "@fontsource-variable/onest@5/index.css",
      "@fontsource-variable/onest@5/wght-italic.css",
    ]);
  });

  it("a static one is a file a weight, and a style its package lacks is passed over", async () => {
    const { door } = host({
      "@fontsource/onest@5/metadata.json": metadata({
        variable: false,
        styles: ["italic", "normal"],
      }),
      "@fontsource/onest@5/400.css": text(face("onest-latin-400-normal", "400", "normal", "Onest")),
      "@fontsource/onest@5/700.css": text(face("onest-latin-700-normal", "700", "normal", "Onest")),
      "@fontsource/onest@5/400-italic.css": text(
        face("onest-latin-400-italic", "400", "italic", "Onest"),
      ),
    });
    const found = await fontsourceFamily("onest", door);
    expect(found.kind === "family" && found.files).toEqual([
      "onest-latin-400-italic.woff2",
      "onest-latin-400-normal.woff2",
      "onest-latin-700-normal.woff2",
    ]);
  });

  it("is absent when no package has its name, its description is another shape, or it has no face", async () => {
    expect(await fontsourceFamily("no-such-family", host({}).door)).toEqual({ kind: "absent" });
    expect(
      await fontsourceFamily(
        "onest",
        host({ "@fontsource/onest@5/metadata.json": metadata({ family: "On'est}" }) }).door,
      ),
    ).toEqual({ kind: "absent" });
    expect(
      await fontsourceFamily(
        "onest",
        host({ "@fontsource/onest@5/metadata.json": metadata({}) }).door,
      ),
    ).toEqual({ kind: "absent" });
  });

  it("asks nothing for a name that is no slug", async () => {
    const { door, asked } = host({});
    for (const slug of ["", "../etc", "Onest", "a/b", "a--b", "-a"])
      expect(await fontsourceFamily(slug, door)).toEqual({ kind: "absent" });
    expect(asked).toEqual([]);
  });

  it("is unreached, not absent, when the host answers nothing or fails", async () => {
    expect(
      await fontsourceFamily("onest", host({ "@fontsource/onest@5/metadata.json": 0 }).door),
    ).toEqual({ kind: "unreached" });
    expect(
      await fontsourceFamily(
        "onest",
        host({
          "@fontsource/onest@5/metadata.json": metadata({}),
          "@fontsource-variable/onest@5/index.css": 503,
        }).door,
      ),
    ).toEqual({ kind: "unreached" });
  });

  it("writes each rule again from its values, so nothing else of an answer reaches a screen", async () => {
    const { door } = host({
      "@fontsource/onest@5/metadata.json": metadata({}),
      "@fontsource-variable/onest@5/index.css": text(
        `@font-face { font-family: 'x'; font-weight: 400; src: url(./files/onest-latin-wght-normal.woff2); unicode-range: U+0-7F; background: url(https://elsewhere.example/a.png); }\n@font-face { font-weight: 400; src: url(./files/other-latin-wght-normal.woff2); unicode-range: U+0-7F; }`,
      ),
    });
    const found = await fontsourceFamily("onest", door);
    expect(found.kind === "family" && found.files).toEqual(["onest-latin-wght-normal.woff2"]);
    expect(found.kind === "family" && found.css).not.toContain("elsewhere");
  });
});

describe("a face's file", () => {
  it("comes from the variable package or the static one, by its name", async () => {
    const { door, asked } = host({
      "@fontsource-variable/onest@5/files/onest-latin-wght-normal.woff2": WOFF2,
      "@fontsource/onest@5/files/onest-latin-400-normal.woff2": WOFF2,
    });
    expect(await fontsourceFile("onest", "onest-latin-wght-normal.woff2", door)).toEqual(WOFF2);
    expect(await fontsourceFile("onest", "onest-latin-400-normal.woff2", door)).toEqual(WOFF2);
    expect(asked).toEqual([
      "@fontsource-variable/onest@5/files/onest-latin-wght-normal.woff2",
      "@fontsource/onest@5/files/onest-latin-400-normal.woff2",
    ]);
  });

  it("is refused when it is another family's, another kind of file, or no font", async () => {
    const { door, asked } = host({
      "@fontsource-variable/onest@5/files/onest-latin-wght-normal.woff2": text("<html>"),
    });
    expect(await fontsourceFile("onest", "inter-latin-wght-normal.woff2", door)).toBeNull();
    expect(await fontsourceFile("onest", "onest-latin.ttf", door)).toBeNull();
    expect(await fontsourceFile("onest", "../package.json", door)).toBeNull();
    expect(asked).toEqual([]);
    expect(await fontsourceFile("onest", "onest-latin-wght-normal.woff2", door)).toBeNull();
    expect(await fontsourceFile("onest", "onest-greek-wght-normal.woff2", door)).toBeNull();
  });

  it("is unreached when the host answers nothing", async () => {
    const { door } = host({
      "@fontsource-variable/onest@5/files/onest-latin-wght-normal.woff2": 0,
    });
    expect(await fontsourceFile("onest", "onest-latin-wght-normal.woff2", door)).toBe("unreached");
  });
});
