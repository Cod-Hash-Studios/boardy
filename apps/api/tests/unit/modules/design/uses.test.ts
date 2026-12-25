import { describe, expect, it } from "bun:test";
import { edited, unedited } from "../../../../src/modules/design/rewrite";
import { defaultEdits, hereEdits, stretchEdit, usesIn } from "../../../../src/modules/design/uses";

describe("DSG-12: a component's texts", () => {
  it("tells a file written again as the one stretch that differs, never half a character", () => {
    for (const [was, now] of [
      ["<b>👋</b>", "<b>👌</b>"],
      ["a👋", "a🐋"],
      ["aa", "aaa"],
      ["aaa", "a"],
      ["", "x"],
    ] as const) {
      const edits = stretchEdit(was, now);
      expect(edited(was, edits)).toBe(now);
      expect(unedited(now, edits)).toBe(was);
      for (const edit of edits) expect(/\p{Surrogate}/u.test(edit.was + edit.now)).toBe(false);
    }
    expect(stretchEdit("a", "a")).toEqual([]);
  });

  it("sets one said already beside one that was not, each once", () => {
    const html = '<cb-b ton="vif" class="x">A</cb-b>';
    const spec = { settings: { ton: { values: ["vif", "doux"], once: [] } }, states: ["hover"] };
    const edits = hereEdits(html, "b", spec, {
      where: "here",
      path: "a.html",
      sha256: "",
      at: 0,
      settings: { ton: "doux" },
      state: "hover",
      words: "B",
    });
    const now = edited(html, edits);
    expect(now).toBe('<cb-b state="hover" ton="doux" class="x">B</cb-b>');
    expect(unedited(now, edits)).toBe(html);
  });

  it("keeps two attributes apart that nothing parted", () => {
    const html = '<cb-b ton="vif"title="Oui">x</cb-b>';
    const spec = { settings: { ton: { values: ["vif"], once: [] } }, states: [] };
    const edits = hereEdits(html, "b", spec, {
      where: "here",
      path: "a.html",
      sha256: "",
      at: 0,
      settings: { ton: null },
    });
    expect(edited(html, edits)).toBe('<cb-b title="Oui">x</cb-b>');
  });

  it("BRD-56: leaves alone a use that is locked, or in what is", () => {
    const change = (html: string, at: number) =>
      hereEdits(
        html,
        "b",
        { settings: {}, states: ["hover"] },
        {
          where: "here",
          path: "a.html",
          sha256: "",
          at,
          settings: {},
          state: "hover",
        },
      );
    expect(() => change("<cb-b data-cb-locked></cb-b>", 0)).toThrow("locked");
    expect(() => change("<div data-cb-locked><p></p><cb-b></cb-b></div>", 2)).toThrow("locked");
    expect(change("<div data-cb-locked></div><cb-b></cb-b>", 1)).toHaveLength(1);
  });

  it("changes nothing of a part that declares nothing when nothing is asked", () => {
    expect(defaultEdits("<button>Mots</button>", {})).toEqual([]);
  });

  it("reads no words it could not write again as they were", () => {
    const words = (inside: string) =>
      usesIn(`<cb-b>${inside}</cb-b>`, "b", null).map((use) => use.words);
    expect(words("a &amp; b")).toEqual(["a & b"]);
    expect(words("caf&eacute;")).toEqual([null]);
    expect(words("<i>a</i>")).toEqual([null]);
    expect(usesIn("<!-- <cb-b> --><cb-bb></cb-bb>", "b", null)).toEqual([]);
  });
});
