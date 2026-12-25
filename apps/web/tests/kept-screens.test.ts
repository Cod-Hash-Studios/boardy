import { expect, it } from "bun:test";
import type { PackageIndexDTO } from "@app/types/modules/screens/dto";
import { type DocumentKept, type FileKept, toForget } from "@/lib/kept-screens";

/**
 * The screens' pages kept on the machine are bounded (`lib/kept-screens.ts`): past the bound,
 * the files no kept page names go first, then the least recently laid, down to nine tenths of it.
 */
const index: PackageIndexDTO = {
  tag: "t",
  shell: "/shell/x.html",
  seal: "s",
  files: [
    { path: "variables.css", sha256: "vars", mediaType: "text/css", size: 10 },
    { path: "assets/logo.png", sha256: "logo", mediaType: "image/png", size: 10 },
  ],
};

const document = (screen: string, used: number, names: string[]): DocumentKept => ({
  screen,
  key: `${screen}@1`,
  names,
  size: 10,
  used,
});
const file = (sha256: string, used: number, names: string[] = []): FileKept => ({
  sha256,
  mediaType: "image/png",
  names,
  size: 10,
  used,
});

it("forgets nothing under the bound", () => {
  const held = { documents: [document("a", 1, ["assets/logo.png"])], files: [file("logo", 1)] };
  expect(toForget(held, [{ board: "b", index, fonts: {} }], 20)).toEqual({
    documents: [],
    files: [],
    weight: 20,
  });
});

it("past the bound, forgets the files no page names first, then the least recently laid", () => {
  const held = {
    documents: [document("old", 1, ["assets/logo.png"]), document("new", 9, ["variables.css"])],
    files: [
      // The logo of the past, replaced since: no index names it, laid a moment ago all the same.
      file("logo-before", 10),
      file("logo", 2),
      // The sheet names a font, which the fonts map names: neither is an orphan.
      file("vars", 8, ["fonts/inter.woff2"]),
      file("inter", 3),
    ],
  };
  const fonts = { "fonts/inter.woff2": "inter" };
  // 60 bytes held against a bound of 50: down to 45, two to go.
  const gone = toForget(held, [{ board: "b", index, fonts }], 50);
  expect(gone.files.map((one) => one.sha256)).toEqual(["logo-before"]);
  expect(gone.documents.map((one) => one.screen)).toEqual(["old"]);
  expect(gone.weight).toBe(40);
});
