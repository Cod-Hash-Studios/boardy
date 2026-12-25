import { describe, expect, it } from "bun:test";
import { type ScreenEdit, screenEditSchema } from "@app/types/modules/screens/inputs";
import { applyEdits, takeBack } from "../../../../src/modules/screens/edits";
import { withoutIds } from "../../../../src/modules/screens/ids";
import { treeOf } from "../../../../src/modules/screens/tree";
import { worked } from "../../../helpers/work";

/** BRD-56: what the board's layers do to an element, written in its screen's file. */
const PAGE =
  "<body><section><h1>Offres</h1><p style=\"display:flex;background:url('a;b.png')\">Un</p></section><ul><li>A</li><li>B $& C</li></ul></body>";
// body 0, section 1, h1 2, p 3, ul 4, li 5, li 6.

describe("a layer renamed, hidden, locked (BRD-56)", () => {
  it("names an element for people, and gives it back the name its words give", () => {
    const named = applyEdits(PAGE, [{ kind: "name", at: 1, name: 'Les "offres"' }]);
    expect(treeOf(named)[0]).toMatchObject({ at: 1, kind: "section", words: 'Les "offres"' });
    expect(applyEdits(named, [{ kind: "name", at: 1, name: null }])).toBe(PAGE);
  });

  it("names it by the very letters typed, a reference among them", () => {
    const named = applyEdits(PAGE, [{ kind: "name", at: 1, name: "R&D &amp; co" }]);
    expect(treeOf(named)[0]?.words).toBe("R&D &amp; co");
  });

  it("keeps a wrapper the tree would skip once a person named it", () => {
    const page = "<div><div><p>Un</p></div></div>";
    expect(treeOf(page)).toMatchObject([{ at: 2 }]);
    expect(treeOf(applyEdits(page, [{ kind: "name", at: 1, name: "Boîte" }]))).toMatchObject([
      { at: 1, words: "Boîte", children: [{ at: 2 }] },
    ]);
  });

  it("takes an element out of the page and puts it back as it was, its own display with it", () => {
    const hidden = applyEdits(PAGE, [{ kind: "hide", at: 3, hidden: true }]);
    expect(hidden).toContain("display:none");
    expect(hidden).toContain("background:url('a;b.png')");
    expect(treeOf(hidden)[0]?.children[1]).toMatchObject({ at: 3, hidden: true });
    // Hidden twice, it still knows the display it had.
    const twice = applyEdits(hidden, [{ kind: "hide", at: 3, hidden: true }]);
    const back = applyEdits(twice, [{ kind: "hide", at: 3, hidden: false }]);
    expect(back).toContain("<p style=\"background:url('a;b.png');display:flex\">Un</p>");
    const plain = applyEdits(PAGE, [{ kind: "hide", at: 2, hidden: true }]);
    expect(applyEdits(plain, [{ kind: "hide", at: 2, hidden: false }])).toBe(PAGE);
  });

  it("refuses every other change of a locked element and of what it holds, until it is freed", () => {
    const locked = applyEdits(PAGE, [{ kind: "lock", at: 1, locked: true }]);
    expect(treeOf(locked)[0]).toMatchObject({ at: 1, locked: true });
    const refused = [
      { kind: "text", at: 2, text: "Non" },
      { kind: "remove", at: 1 },
      { kind: "place", at: 3, left: 0, top: 0 },
      { kind: "move", at: 3, to: 4, where: "before" },
      { kind: "move", at: 5, to: 1, where: "inside" },
    ] as const;
    for (const edit of refused) expect(() => applyEdits(locked, [edit])).toThrow("is locked");
    expect(applyEdits(locked, [{ kind: "name", at: 1, name: "Offres" }])).toContain("data-cb-name");
    expect(applyEdits(locked, [{ kind: "lock", at: 1, locked: false }])).toBe(PAGE);
    expect(applyEdits(locked, [{ kind: "remove", at: 4 }])).not.toContain("<ul>");
  });

  it("refuses what would take a locked element away with what holds it, and lets things go beside it", () => {
    const locked = applyEdits(PAGE, [{ kind: "lock", at: 2, locked: true }]);
    expect(() => applyEdits(locked, [{ kind: "remove", at: 1 }])).toThrow("2 is locked");
    expect(() => applyEdits(locked, [{ kind: "html", at: 1, html: "Rien" }])).toThrow("is locked");
    expect(applyEdits(locked, [{ kind: "move", at: 5, to: 2, where: "after" }])).toContain(
      "</h1><li>A</li>",
    );
    expect(() => applyEdits(locked, [{ kind: "move", at: 5, to: 2, where: "inside" }])).toThrow(
      "is locked",
    );
  });

  it("keeps a hidden element out of the page when its layout is set, for when it comes back", () => {
    const edits: ScreenEdit[][] = [
      [{ kind: "hide", at: 3, hidden: true }],
      [{ kind: "style", at: 3, values: { display: "grid", gap: "8px" } }],
    ];
    const set = edits.reduce(applyEdits, PAGE);
    expect(set).toContain("gap:8px");
    expect(set).toContain("display:none");
    expect(set).not.toContain("display:grid");
    expect(applyEdits(set, [{ kind: "hide", at: 3, hidden: false }])).toContain("display:grid");
  });

  it("leaves none of its marks in a file that goes out, a hidden element still hidden", () => {
    const marked = applyEdits(PAGE, [
      { kind: "name", at: 3, name: "Un" },
      { kind: "hide", at: 3, hidden: true },
      { kind: "lock", at: 3, locked: true },
    ]);
    expect(withoutIds(marked)).not.toContain("data-cb-");
    expect(withoutIds(marked)).toContain("display:none");
  });
});

describe("a layer moved (BRD-56)", () => {
  const move = (at: number, to: number, where: "before" | "after" | "inside", page = PAGE) =>
    applyEdits(page, [{ kind: "move", at, to, where }]);

  it("before, after or into another, every other byte kept, and back", () => {
    expect(move(6, 5, "before")).toBe(
      PAGE.replace("<li>A</li><li>B $& C</li>", () => "<li>B $& C</li><li>A</li>"),
    );
    expect(move(6, 5, "before", move(5, 6, "after"))).toBe(PAGE);
    const within = move(2, 4, "inside");
    expect(within).toContain("<li>B $& C</li><h1>Offres</h1></ul>");
    expect(within).toContain("<section><p ");
  });

  it("refuses an element moved into itself, or beside what it holds", () => {
    expect(() => move(1, 1, "inside")).toThrow("cannot be moved");
    expect(() => move(1, 2, "after")).toThrow("cannot be moved");
  });

  it("refuses one the file does not close, and one put into what holds nothing", () => {
    const open = "<ul><li>A<li>B<li>C</ul><img><p>x</p>";
    expect(() => move(1, 3, "after", open)).toThrow("never closes");
    // The last of them would take the end of what holds it.
    expect(() => move(3, 5, "before", open)).toThrow("never closes");
    expect(() => move(5, 1, "after", open)).toThrow("never closes");
    expect(() => move(5, 4, "inside", open)).toThrow("cannot be moved");
  });

  it("comes alone, the places other edits name being those of before it", () => {
    expect(() =>
      applyEdits(PAGE, [
        { kind: "move", at: 2, to: 4, where: "after" },
        { kind: "remove", at: 5 },
      ]),
    ).toThrow("comes alone");
  });
});

describe("an element's look, set by hand (BRD-57)", () => {
  const styled = (at: number, values: Record<string, string | null>) =>
    applyEdits(PAGE, [{ kind: "style", at, values }]);

  it("writes a value in the element's own style, the others kept, and takes it out", () => {
    expect(styled(2, { color: "var(--encre)" })).toBe(
      PAGE.replace("<h1>", '<h1 style="color:var(--encre)">'),
    );
    const dressed = styled(3, { "font-size": "18px" });
    expect(dressed).toContain("display:flex;background:url('a;b.png');font-size:18px");
    expect(applyEdits(dressed, [{ kind: "style", at: 3, values: { "font-size": null } }])).toBe(
      PAGE,
    );
  });

  it("refuses what is no one value: another declaration, a block, an address, an open string", () => {
    const refused = [
      "red;background:url(//x)",
      "red}body{display:none",
      "url(https://x.y/z)",
      "image-set('a' 1x)",
      '"Outfit',
      "calc((1px + 2px)",
      "1px)",
      "red/*",
      "[a",
      "a&quot",
      "\\75rl(x)",
      "a\nb",
    ];
    for (const value of refused)
      expect([
        value,
        screenEditSchema.safeParse({ kind: "style", at: 1, values: { color: value } }).success,
      ]).toEqual([value, false]);
    for (const value of ["var(--encre)", '"Outfit", sans-serif', "calc(1px + (2px * 3))", "0"])
      expect(
        screenEditSchema.safeParse({ kind: "style", at: 1, values: { width: value } }).success,
      ).toBe(true);
    expect(
      screenEditSchema.safeParse({ kind: "style", at: 1, values: { behavior: "x" } }).success,
    ).toBe(false);
  });

  it("keeps the declarations around a string the file writes with references", () => {
    const quoted = applyEdits("<p>x</p>", [
      { kind: "style", at: 0, values: { "font-family": '"Geist"', color: "red" } },
    ]);
    expect(applyEdits(quoted, [{ kind: "style", at: 0, values: { gap: "8px" } }])).toBe(
      '<p style="font-family:&quot;Geist&quot;;color:red;gap:8px">x</p>',
    );
  });

  it("reads a style of any length once, whatever it leaves open", () => {
    const page = `<p style="--a:'x;y';/* it's; */--b:${"(".repeat(200_000)}">x</p>`;
    const { answer: styled, work } = worked(() =>
      applyEdits(page, [{ kind: "style", at: 0, values: { color: "red" } }]),
    );
    expect(work).toBeLessThan(1000);
    expect(styled).toContain("--a:'x;y';/* it's; */--b:((");
  });

  it("changes what an image shows with an image of the project alone, and says it", () => {
    const page = '<img src="assets/a.png" srcset="assets/a2.png 2x"><p>x</p>';
    const edit = (at: number) => ({ kind: "image", at, src: "assets/b.webp", alt: 'Le "chef"' });
    expect(applyEdits(page, [edit(0) as ScreenEdit])).toBe(
      '<img src="assets/b.webp" alt="Le &quot;chef&quot;"><p>x</p>',
    );
    expect(() => applyEdits(page, [edit(1) as ScreenEdit])).toThrow("is no image");
    for (const src of ["https://x.y/a.png", "assets/../a.png", 'assets/a.png" onerror="x'])
      expect(screenEditSchema.safeParse({ ...edit(0), src }).success).toBe(false);
  });
});

describe("an element added, doubled, and a change taken back (BRD-58, BRD-59)", () => {
  const add = (at: number, where: "before" | "after" | "inside", element: unknown): ScreenEdit =>
    screenEditSchema.parse({ kind: "add", at, where, element });

  it("adds what the API writes, a person's words as text", () => {
    expect(applyEdits(PAGE, [add(2, "after", { what: "text", words: "<b>Deux" })])).toBe(
      PAGE.replace("</h1>", "</h1><p>&lt;b&gt;Deux</p>"),
    );
    expect(applyEdits(PAGE, [add(4, "inside", { what: "part", src: "parts/nav.html" })])).toContain(
      '</li><boardy-part src="parts/nav.html"></boardy-part></ul>',
    );
    expect(() => applyEdits("<img>", [add(0, "inside", { what: "block" })])).toThrow(
      "Nothing goes",
    );
    const locked = applyEdits(PAGE, [{ kind: "lock", at: 1, locked: true }]);
    expect(() => applyEdits(locked, [add(2, "after", { what: "block" })])).toThrow("is locked");
    expect(() => applyEdits(locked, [{ kind: "duplicate", at: 2 }])).toThrow("is locked");
  });

  it("removes none its file does not close: the end of what holds it would go with it", () => {
    const open = "<ul><li>A<li>B<li>C</ul><p>x</p>";
    for (const at of [1, 3])
      expect(() => applyEdits(open, [{ kind: "remove", at }])).toThrow("never closes");
    expect(() => applyEdits(open, [{ kind: "html", at: 1, html: "Z" }])).toThrow("never closes");
    expect(applyEdits(open, [{ kind: "html", at: 3, html: "Z" }])).toBe(
      "<ul><li>A<li>B<li>Z</ul><p>x</p>",
    );
    expect(applyEdits(open, [{ kind: "remove", at: 0 }])).toBe("<p>x</p>");
  });

  it("doubles an element and all it holds, after it, and none its file does not close", () => {
    expect(applyEdits(PAGE, [{ kind: "duplicate", at: 6 }])).toBe(
      PAGE.replace("</li></ul>", () => "</li><li>B $& C</li></ul>"),
    );
    expect(() => applyEdits("<ul><li>A<li>B</ul>", [{ kind: "duplicate", at: 1 }])).toThrow(
      "never closes",
    );
    expect(() => applyEdits("<ul><li>A<li>B</ul>", [{ kind: "duplicate", at: 2 }])).toThrow(
      "never closes",
    );
  });

  it("cuts no character in two: half of one is no text a database keeps", () => {
    for (const [was, now] of [
      ["<p>😀</p>", "<p>😁</p>"],
      ["<p>😀</p>", "<p>\u{1fa00}</p>"],
    ] as const) {
      const { start, end, text } = takeBack(was, now);
      // Half a character encodes as the replacement character.
      expect(new TextDecoder().decode(new TextEncoder().encode(text))).toBe(text);
      expect(now.slice(0, start) + text + now.slice(end)).toBe(was);
    }
  });

  it("takes any change back to the byte, and makes it again", () => {
    const edits: ScreenEdit[] = [
      { kind: "remove", at: 3 },
      { kind: "duplicate", at: 6 },
      { kind: "move", at: 2, to: 6, where: "after" },
      { kind: "hide", at: 3, hidden: true },
      { kind: "style", at: 1, values: { gap: "8px" } },
      { kind: "text", at: 2, text: "Offres" },
    ];
    const back = (now: string, { start, end, text }: ReturnType<typeof takeBack>) =>
      now.slice(0, start) + text + now.slice(end);
    for (const edit of edits) {
      const after = applyEdits(PAGE, [edit]);
      expect(back(after, takeBack(PAGE, after))).toBe(PAGE);
      expect(back(PAGE, takeBack(after, PAGE))).toBe(after);
    }
  });
});
