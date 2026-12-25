import { describe, expect, it } from "bun:test";
import type { StyleProperty } from "@app/types/modules/screens/enums";
import type { Token } from "@/lib/tokens";
import { holds, ScreenLook, sizeOf, wordsOf } from "@/modules/boards/components/element-look";
import {
  lengthTyped,
  measureOf,
  readTyped,
  standingOf,
  stepped,
} from "@/modules/boards/components/element-values";

const SHEET = ":root{--encre:#10241b} .carte{padding:var(--espace-m) 8px;color:var(--encre)}";
const FILE = `<!doctype html><html><head><link rel="stylesheet" href="variables.css"><style>
  h1{font-size:40px;color:red} .titre{font-size:44px} #un{font-size:48px}
  .carte h1:hover{color:blue} .fort{color:green!important}
  @media (max-width: 500px){h1{line-height:1}} @media (min-width: 501px){h1{line-height:1.2}}
  </style></head><body>
  <div class="carte" data-cb-at="0"><h1 class="titre" data-cb-at="1">Un  toit</h1>
  <h1 id="un" class="titre fort" style="color:pink;gap:4px" data-cb-at="2">Deux</h1>
  <p data-cb-at="3">Avec <b data-cb-at="4">gras</b><script>window.ran = 1</script></p><template><i data-cb-at="7">x</i></template></div>
  </body></html>`;

const look = new ScreenLook(FILE, SHEET, 390);
const of = (at: number, property: StyleProperty) => look.look(look.at(at) as Element)[property];

describe("an element's look, read from its files (BRD-57)", () => {
  it("takes the strongest rule, then the last, the element's own style over both", () => {
    expect(of(1, "font-size")).toBe("44px");
    expect(of(2, "font-size")).toBe("48px");
    expect(of(2, "color")).toBe("green");
    expect(of(2, "gap")).toBe("4px");
    expect(of(1, "color")).toBe("red");
  });

  it("keeps a variable as written, in a shorthand too, and hands a text what holds it says", () => {
    expect(of(0, "padding-top")).toBe("var(--espace-m)");
    expect(of(0, "padding-left")).toBe("8px");
    expect(of(3, "color")).toBe("var(--encre)");
    expect(of(3, "padding-top")).toBeUndefined();
  });

  it("reads the queries of the screen's own width, and runs nothing of the file", () => {
    expect(of(1, "line-height")).toBe("1");
    expect(holds("(min-width: 40em)", 1440)).toBe(true);
    expect(holds("(prefers-color-scheme: dark)", 1440)).toBe(false);
    expect((window as unknown as { ran?: number }).ran).toBeUndefined();
  });

  it("reads a width written as a range, as Tailwind writes its breakpoints", () => {
    const at = (query: string) => [639, 640, 641].filter((width) => holds(query, width));
    expect(at("(width >= 40rem)")).toEqual([640, 641]);
    expect(at("(width > 640px)")).toEqual([641]);
    expect(at("(width<40rem)")).toEqual([639]);
    expect(at("screen and (639px <= width <= 40rem)")).toEqual([639, 640]);
    expect(at("(700px > width) and (width >= 641px)")).toEqual([641]);
    expect(at("(height >= 1px)")).toEqual([]);
  });

  it("counts what the file wrote, and gives an element's words only when it holds nothing else", () => {
    // The script and the template bear no place, and count: the API's places do.
    expect(sizeOf(look.at(0) as Element)).toBe(8);
    expect(wordsOf(look.at(1) as Element)).toBe("Un toit");
    expect(wordsOf(look.at(3) as Element)).toBeNull();
  });
});

const token = (name: string, kind: Token["kind"], value: string): Token => ({
  name,
  kind,
  value,
  themes: {},
});
const TOKENS = [
  token("--encre", "color", "#10241b"),
  token("--texte", "color", "var(--encre)"),
  token("--menthe", "color", "#bfe3d0"),
  token("--espace-m", "spacing", "16px"),
  token("--espace-l", "spacing", "1.5rem"),
];

describe("a value against the project's variables (BRD-57)", () => {
  it("is one, or is offered the closest, or is let be", () => {
    expect(standingOf("color", "var(--texte)", TOKENS)).toEqual({ is: "token", name: "--texte" });
    expect(standingOf("color", "rgb(16, 36, 28)", TOKENS)).toMatchObject({
      is: "loose",
      closest: { name: "--encre" },
    });
    expect(standingOf("gap", "23px", TOKENS)).toMatchObject({ closest: { name: "--espace-l" } });
    expect(standingOf("gap", "80px", TOKENS)).toEqual({ is: "loose", closest: null });
    for (const value of ["0px", "normal", "0"])
      expect(standingOf("gap", value, TOKENS)).toEqual({ is: "free" });
    // The project has no variable for a text's size: nothing to say of one written in full.
    expect(standingOf("font-size", "23px", TOKENS)).toEqual({ is: "free" });
  });
});

describe("a value typed, stepped (BRD-60)", () => {
  it("works a sum out in the value's unit, and refuses what is none", () => {
    expect(lengthTyped("16*2", "px")).toBe("32px");
    expect(lengthTyped("(8 + 4) / 2", "rem")).toBe("6rem");
    expect(lengthTyped("1,5rem", "px")).toBe("1.5rem");
    expect(lengthTyped("-0.02em", "px")).toBe("-0.02em");
    expect(lengthTyped("auto", "px")).toBe("auto");
    for (const typed of ["16/0", "16*", "(4", "4 4", "red;x:y", "url(x)"])
      expect([typed, lengthTyped(typed, "px")]).toEqual([typed, null]);
  });

  it("reads a variable by its name, a colour by its code", () => {
    expect(readTyped("gap", "espace-m", "8px", TOKENS)).toBe("var(--espace-m)");
    expect(readTyped("color", "ABC", undefined, TOKENS)).toBe("#aabbcc");
    expect(readTyped("color", "espace-m", undefined, TOKENS)).toBeNull();
    expect(readTyped("font-family", "Outfit; x", undefined, TOKENS)).toBeNull();
  });

  it("gives a length its unit, and a line's height none", () => {
    expect(readTyped("line-height", "1,5", undefined, TOKENS)).toBe("1.5");
    expect(readTyped("line-height", "30", "24px", TOKENS)).toBe("30px");
    expect(readTyped("padding-top", "16", "0", TOKENS)).toBe("16px");
    expect(measureOf("gap", "0")).toEqual({ number: 0, unit: "px" });
    expect(measureOf("line-height", "1.2")).toEqual({ number: 1.2, unit: "" });
  });

  it("goes by one of its unit, by a sixteenth of a letter's, never under its least", () => {
    expect(stepped({ number: 16, unit: "px" }, 10, 0)).toBe("26px");
    expect(stepped({ number: 1, unit: "rem" }, 2, 0)).toBe("1.13rem");
    expect(stepped({ number: 4, unit: "px" }, -10, 0)).toBe("0px");
  });
});
