import { describe, expect, it } from "bun:test";
import fc from "fast-check";
import { blocksOf } from "../../../../src/modules/design/blocks";
import { heldBy } from "../../../../src/modules/design/check";
import { colorOf } from "../../../../src/modules/design/color";
import { looksOf, redrawnIn } from "../../../../src/modules/design/components";
import { surveyOf } from "../../../../src/modules/design/survey";
import { kindsOf, tokensOf } from "../../../../src/modules/design/tokens";
import { valuesOf } from "../../../../src/modules/design/values";
import { SHOP } from "../../../helpers/design";
import { worked } from "../../../helpers/work";

const written = (html: string) =>
  valuesOf(html).map((one) => `${one.kind} ${html.slice(one.start, one.end)}`);

describe("the values a file writes in full", () => {
  it("reads the style blocks, the style attributes and an SVG's own, each at its place", () => {
    expect(
      written(
        `<style>.a{color:#FFF;font:600 14px/1.2 Inter;border-radius:8px 0 .5px}</style><p style='background:rgba(16,36,27,.5)'><svg fill="tan"><path stroke=#24423a></svg>`,
      ),
    ).toEqual([
      "color #FFF",
      "size 14px",
      "radius 8px",
      "radius .5px",
      "color rgba(16,36,27,.5)",
      "color tan",
      "color #24423a",
    ]);
  });

  it("reads one colour whatever its notation, its opacity apart", () => {
    const keys = ["#fff", "white", "rgb(255 255 255)", "hsl(0 0% 100% / 20%)", "oklch(1 0 0)"];
    expect(keys.map((one) => colorOf(one)?.hex)).toEqual(keys.map(() => "#ffffff"));
    expect(colorOf("hsl(0 0% 100% / 20%)")?.alpha).toBe(0.2);
  });

  it("leaves what is no value: comments, scripts, addresses, names, an id, what is computed", () => {
    expect(
      written(
        `<!-- <p style="color:#111"> --><script>const c = '<p style="color:#222">'</script><style>/* a{color:#333} */ #fade{animation:tan 1s;background:url("data:image/svg+xml,%3Csvg fill='#444'") ;content:"#555";font-size:clamp(12px,2vw,20px);color:var(--ink,#666);width:14px}</style><a href="#fff" title="#777">#888</a>`,
      ),
    ).toEqual(["color #666"]);
  });

  it("reads what follows a comment or a quote in a string, and no line's height as a size", () => {
    expect(
      written(
        `<style>/* Ink: main */a{/* was: #000 */color:#111 /* not #222 */;content:"\\"";fill:#333}b{font:1rem/20px Inter;color:#444}</style>`,
      ),
    ).toEqual(["color #111", "color #333", "color #444"]);
  });

  it("places every value where it stands, whatever the file", () => {
    const piece = fc.constantFrom(
      "<style>",
      "</style>",
      'style="',
      '"',
      "'",
      "a{",
      "}",
      ":",
      ";",
      "color:",
      "#fff",
      "rgb(",
      "1,2,3)",
      "/*",
      "*/",
      "<!--",
      "-->",
      "<p ",
      ">",
      "url(",
      "font-size:",
      "12px",
      "é",
      "&#128;",
    );
    fc.assert(
      fc.property(fc.array(piece, { maxLength: 40 }), (pieces) => {
        const html = pieces.join("");
        let after = 0;
        for (const one of valuesOf(html).sort((a, b) => a.start - b.start)) {
          expect(one.start).toBeGreaterThanOrEqual(after);
          after = one.end;
          const said = html.slice(one.start, one.end);
          if (one.kind === "color") expect(colorOf(said)?.hex).toBe(one.key);
          else expect(Number.parseFloat(said)).toBe(Number(one.key));
        }
      }),
      { numRuns: 3000 },
    );
  });
});

describe("the survey", () => {
  const survey = surveyOf(SHOP, []);

  it("gathers near colours around the most used, and says each value, its uses and its files", () => {
    expect(survey.distinct).toEqual({ color: 6, size: 5, radius: 2 });
    expect(survey.groups.filter((group) => group.kind === "color")).toEqual([
      {
        kind: "color",
        token: "--green-750",
        value: "#10241b",
        known: false,
        uses: 6,
        translucent: 1,
        files: ["cart.html", "home.html", "parts/nav.html"],
        values: [
          { value: "#10241b", uses: 5 },
          { value: "#0e2219", uses: 1 },
        ],
        farthest: 0.008,
      },
      expect.objectContaining({ token: "--white", uses: 3, translucent: 0 }),
    ]);
  });

  it("makes one short scale of the sizes, and proposes nothing for a value written once", () => {
    expect(
      survey.groups
        .filter((group) => group.kind !== "color")
        .map(({ token, uses, values }) => [token, uses, values.map((one) => one.value).join(" ")]),
    ).toEqual([
      ["--text-15", 5, "15px 14px"],
      ["--text-28", 2, "28px 30px"],
      ["--radius-full", 3, "999px"],
    ]);
  });

  it("gathers around the sheet's own tokens first, but one a theme changes", () => {
    const sheet = `:root{--ink:#0e2219;--text-body:14px;--paper:#fff}[data-theme="dark"]{--paper:#111}`;
    const known = surveyOf(SHOP, tokensOf(sheet)).groups.filter((group) => group.known);
    expect(known.map(({ token, value, uses }) => [token, value, uses])).toEqual([
      ["--ink", "#0e2219", 6],
      ["--text-body", "14px", 5],
    ]);
  });

  it("takes for no value a token a width or a place of the page changes", () => {
    const sheet = `:root{--text-body:15px;--ink:#10241b}@media (max-width:600px){:root{--text-body:13px}}.night{--ink:#fff}`;
    expect(surveyOf(SHOP, tokensOf(sheet)).groups.filter((group) => group.known)).toEqual([]);
  });

  it("holds nobody up on a file of nothing but colours, nor on a sheet of nothing but aliases", () => {
    const hex = (n: number) => `#${((n * 2654435761) % 2 ** 24).toString(16).padStart(6, "0")}`;
    const colors = Array.from({ length: 130_000 }, (_, n) => `color:${hex(n)}`).join(";");
    const chain = Array.from({ length: 10_000 }, (_, n) => `--c${n}:var(--c${n + 1})`).join(";");
    const survey = worked(() => surveyOf(new Map([["a.html", `<style>a{${colors}}</style>`]]), []));
    expect(survey.answer.distinct.color).toBe(130_000);
    const kinds = worked(() => kindsOf(tokensOf(`:root{${chain};--c10000:#fff}`)));
    expect(kinds.answer.get("--c0")).toBe("color");
    expect(survey.work + kinds.work).toBeLessThan(5000);
  });

  it("gives no token a name the files or the sheet use", () => {
    const files = new Map([
      ["a.html", `<style>:root{--white:red}p{color:#fff}b{color:#fff}</style>`],
    ]);
    expect(surveyOf(files, []).groups[0]?.token).toBe("--white-2");
  });
});

describe("DSG-08: a part drawn again", () => {
  const looks = looksOf(
    new Map([
      ["parts/bouton.html", "<style>.btn:hover{color:red}</style><button class='btn'></button>"],
      ["parts/ligne.html", "<div class='flex'></div>"],
      ["parts/carte.html", "<article class='flex gap-4 rounded-xl'></article>"],
    ]),
  );
  it("is known by its classes, whatever the tag, and never by one that says nothing", () => {
    expect(looks.map((look) => look.path)).toEqual(["parts/bouton.html", "parts/carte.html"]);
    expect(
      redrawnIn(
        "a.html",
        "<a class='wide btn'></a><a class='btn'></a><p class='flex gap-4'></p><cb-bouton class='btn'/><i class='rounded-xl flex p-2 gap-4'></i>",
        looks,
      ),
    ).toEqual([
      { component: "parts/bouton.html", uses: 2 },
      { component: "parts/carte.html", uses: 1 },
    ]);
    expect(redrawnIn("parts/bouton.html", "<button class='btn'></button>", looks)).toEqual([]);
  });

  it("names the part a block is, or could be, and counts no component used", () => {
    const said = (html: string) => new Map(["a", "b"].map((name) => [`${name}.html`, html]));
    const known = blocksOf(said("<a class='wide btn'>Aller</a>".repeat(2)), looks);
    expect(known).toMatchObject([{ component: "parts/bouton.html", known: true }]);
    const free = blocksOf(said("<a class='__CTA'>Aller</a>".repeat(2)), looks);
    expect(free).toMatchObject([{ component: "parts/cta.html", known: false }]);
    expect(blocksOf(said("<cb-bouton>Aller</cb-bouton>".repeat(2)), looks)).toEqual([]);
  });
});

describe("the blocks", () => {
  it("tells the same words written several ways, and a structure drawn again", () => {
    expect(blocksOf(SHOP)).toEqual([
      {
        name: "Demander une démo",
        uses: 3,
        ways: ["a.btn", "a.cta.wide", "button"],
        files: ["cart.html", "home.html", "parts/nav.html"],
        component: "parts/btn.html",
        known: false,
      },
      {
        name: "article.card",
        uses: 3,
        ways: ["article.card"],
        files: ["cart.html", "home.html"],
        component: "parts/card.html",
        known: false,
      },
    ]);
  });
});

describe("DSG-04: the sheet's tokens", () => {
  it("says what each is for, by its value then by its name, with its worth under each theme", () => {
    const tokens = tokensOf(`:root{--ink:#10241b;--on:var(--ink);--loop:var(--loop);--text-15:15px;
      --font-body:Inter,sans-serif;--font-14:.875rem;--space-4:16px;--gap:clamp(8px,2vw,16px);
      --radius-full:999px;--shadow-1:0 1px 2px rgba(0,0,0,.2);--z-menu:10;--veil:#0008}
      [data-theme="dark"]{--ink:#fff;--glow:#fcc419} .card{--ink:red}`);
    expect(Object.fromEntries(kindsOf(tokens))).toEqual({
      "--ink": "color",
      "--on": "color",
      "--loop": "other",
      "--text-15": "size",
      "--font-body": "font",
      "--font-14": "size",
      "--space-4": "spacing",
      "--gap": "spacing",
      "--radius-full": "radius",
      "--shadow-1": "shadow",
      "--z-menu": "other",
      "--veil": "color",
      "--glow": "color",
    });
    expect(tokens[0]).toEqual({
      name: "--ink",
      value: "#10241b",
      themes: { dark: "#fff" },
      local: true,
    });
    expect(tokens.at(-1)).toEqual({
      name: "--glow",
      value: "",
      themes: { dark: "#fcc419" },
      local: false,
    });
  });
});

describe("DSG-05: a value typed in full though a token holds it", () => {
  const tokens = tokensOf(
    `:root{--ink:#10241b;--text-15:15px;--radius-8:8px}[data-theme=dark]{--ink:#fff}`,
  );
  it("tells near colours and equal lengths, one a theme changes too", () => {
    expect(
      heldBy(
        `<style>a{color:#10241B;background:rgb(14 34 25);fill:#10241b;font-size:15px}b{font-size:14px;border-radius:8px}</style>`,
        tokens,
      ),
    ).toEqual([
      {
        token: "--ink",
        values: [
          { value: "#10241b", uses: 2 },
          { value: "#0e2219", uses: 1 },
        ],
      },
      { token: "--text-15", values: [{ value: "15px", uses: 1 }] },
      { token: "--radius-8", values: [{ value: "8px", uses: 1 }] },
    ]);
  });
  it("says nothing of a token used, of an opacity, nor of a corner as wide as a text", () => {
    expect(
      heldBy(
        `<style>a{color:var(--ink);background:#10241b80;border-radius:15px;padding:8px}</style>`,
        tokens,
      ),
    ).toEqual([]);
  });
});
