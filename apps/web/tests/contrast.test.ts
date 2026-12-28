import { describe, expect, it } from "bun:test";
import { filesIn, read } from "@app/testing/files";
// The same conversion writes the native app's theme, so both apps paint what is measured.
import {
  alphaOf,
  blocks,
  composite,
  luminance,
  luminanceOver,
  ratio,
  ratioOver,
  stylesheet,
  themeBlocks,
  themeTokens,
} from "@app/tooling/colour";
import ts from "typescript";
import { toggleVariants } from "@/components/ui/toggle";

/**
 * WCAG 2.2 contrast: 4.5:1 for text, 3:1 for a control's boundary and state (SC 1.4.11).
 * Values are read from the stylesheet, not copied, so a reverted stylesheet fails here.
 * A token can clear its ratio yet be painted below it, at an opacity or on another surface.
 * So the painted pairs are measured too, read from the components' classes.
 */
const CSS = stylesheet(await Bun.file(new URL("../src/app/globals.css", import.meta.url)).text());

const tokens = (selector: string) => themeTokens(CSS, selector);

const TOAST = await read("apps/web/src/components/ui/toaster.tsx");

/**
 * Every preset in both schemes: the
 * default's `:root` and `.dark`, then each other preset's two blocks. Its
 * control: a block missed would leave its preset unmeasured.
 */
const THEMES = themeBlocks(CSS);
if (
  THEMES.length < 2 ||
  THEMES.filter(({ scheme }) => scheme === "dark").length !== THEMES.length / 2
)
  throw new Error(`globals.css: ${THEMES.length} theme blocks, not a light and a dark per preset`);

/** Reads each step from the `gray N` CSS comment after its declaration. */
function grayScale(selector: string): Map<number, string> {
  // A rule opened by several selectors is each one's block: `.light, :root` is `:root`'s.
  const block = CSS.nodes.find((node) => node.type === "rule" && node.selectors.includes(selector));
  if (block?.type !== "rule") throw new Error(`no ${selector} block in globals.css`);
  const steps = new Map<number, string>();
  block.each((node) => {
    const step = node.type === "comment" ? /^gray (\d+)$/.exec(node.text) : null;
    const before = node.prev();
    if (step && before?.type === "decl" && before.value.startsWith("oklch("))
      steps.set(Number(step[1]), before.value);
  });
  return steps;
}

const SOURCES = await Promise.all(
  [
    ...(await filesIn("apps/web/src/components/**/*.tsx")),
    ...(await filesIn("apps/web/src/app/**/*.tsx")),
  ].map(async (path) => ({
    file: path.slice("apps/web/".length),
    tree: ts.createSourceFile(
      path,
      await read(path),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    ),
  })),
);

/** A template literal's parts are joined without its interpolations. Comments and JSX text are skipped. */
function classStrings(): { file: string; classes: string }[] {
  return SOURCES.flatMap(({ file, tree }) => {
    const found: { file: string; classes: string }[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
        found.push({ file, classes: node.text });
      else if (ts.isTemplateExpression(node)) {
        const parts = [node.head.text, ...node.templateSpans.map((span) => span.literal.text)];
        found.push({ file, classes: parts.join(" ") });
      }
      ts.forEachChild(node, visit);
    };
    visit(tree);
    return found;
  });
}

function focusTintedItems() {
  const tinted = classStrings().filter(({ classes }) =>
    /(^|\s)(?:focus|data-highlighted):bg-accent(\s|$)/.test(classes),
  );
  if (tinted.length === 0)
    throw new Error("no data-highlighted:bg-accent found: the scan reads nothing");
  return tinted;
}

/** In the dark theme, a `dark:` ring replaces the plain one of the same class string. */
function focusRings(theme: "light" | "dark") {
  const rings: { file: string; utility: string; token: string; share: number }[] = [];
  for (const { file, classes } of classStrings()) {
    const found = [
      ...classes.matchAll(
        /(?:^|\s)((dark:)?[\w:[\]>=-]*focus[\w:[\]>=-]*:ring-([a-z-]+?)(?:\/(\d+))?)(?=\s|$)/g,
      ),
    ];
    const forTheme = found.filter((hit) => (theme === "dark" ? !!hit[2] : !hit[2]));
    const chosen =
      theme === "dark" && forTheme.length === 0 ? found.filter((hit) => !hit[2]) : forTheme;
    for (const hit of chosen) {
      const token = hit[3] ?? "";
      // `ring-3`, `ring-offset-…`: a width, not a colour.
      if (/^\d|^offset/.test(token)) continue;
      rings.push({ file, utility: hit[1] ?? "", token, share: hit[4] ? Number(hit[4]) / 100 : 1 });
    }
  }
  if (rings.length === 0) throw new Error("no focus ring found: the scan reads nothing");
  return rings;
}

/** A gray, 0 to 1, as the glass's `backdrop-filter` leaves it: its contrast, then its brightness. */
function throughGlass(gray: number, selector: string): string {
  const share = (token: string) => Number(blocks(CSS, selector)[0]?.get(token));
  const seen = ((gray - 0.5) * share("glass-contrast") + 0.5) * share("glass-brightness");
  const kept = Math.min(1, Math.max(0, seen));
  const linear = kept <= 0.04045 ? kept / 12.92 : ((kept + 0.055) / 1.055) ** 2.4;
  return `oklch(${Math.cbrt(linear)} 0 0)`;
}

/** Compares unrounded: rounding first would let 4.496 pass as 4.50. */
function verdict(label: string, measured: number, floor: number): string {
  return `${label}: ${measured >= floor ? "clears" : measured.toFixed(3)}`;
}

describe("design token contrast", () => {
  it("a selection's surface is a step of its own, apart from the component backgrounds it holds", () => {
    // A selection holds secondary badges and buttons, which vanish on a surface of their own step.
    for (const [theme, selector] of THEMES.map(({ name, selector }) => [name, selector] as const)) {
      const values = tokens(selector);
      const selected = values.get("selected");
      expect(`${theme} --selected ${selected === undefined ? "missing" : "set"}`).toBe(
        `${theme} --selected set`,
      );
      for (const held of ["secondary", "muted", "accent"])
        expect(
          `${theme} --${held} ${values.get(held) === selected ? "is" : "differs from"} --selected`,
        ).toBe(`${theme} --${held} differs from --selected`);
    }
  });

  it("a text on glass reads over whatever is behind it, from black to white", () => {
    const glass = THEMES.filter(({ selector }) => tokens(selector).has("glass-fill"));
    expect(glass.map(({ scheme }) => scheme).sort()).toEqual(["dark", "light"]);
    const failures: string[] = [];
    for (const { name, selector } of glass) {
      const values = tokens(selector);
      for (const text of ["foreground", "muted-foreground"])
        for (const page of [0, 1]) {
          const measured = ratioOver(
            values.get(text) ?? "",
            values.get("glass-fill") ?? "",
            throughGlass(page, selector),
          );
          if (measured < 4.5)
            failures.push(`${name}: --${text} on glass over ${page}: ${measured.toFixed(2)}`);
        }
    }
    expect(failures.join("\n")).toBe("");
  });

  /**
   * What the kit draws on `--selected`. Unequal is not enough, since a near-equal step vanishes.
   * Each part must differ by at least one step of the scale, the smallest a hover relies on.
   */
  const ON_SELECTED: { part: string; file: string; utility: string }[] = [
    // Outline badges and buttons are drawn like the secondary ones, by their fill.
    { part: "a secondary or outline badge's fill", file: "badge.tsx", utility: "bg-badge" },
    { part: "a link badge's hover", file: "badge.tsx", utility: "[a]:hover:bg-badge-hover" },
    { part: "a secondary or outline button's fill", file: "button.tsx", utility: "bg-secondary" },
    { part: "a ghost button's hover", file: "button.tsx", utility: "hover:bg-muted" },
  ];

  for (const [theme, selector] of THEMES.map(({ name, selector }) => [name, selector] as const)) {
    it(`${theme}: every part drawn on a selection shows on it at least by one step of the scale`, () => {
      const values = tokens(selector);
      const color = (token: string) => {
        const value = values.get(token);
        if (!value) throw new Error(`${selector} declares no --${token}`);
        return value;
      };
      // The next gray step above --secondary, not its hover, which may skip a step.
      const steps = grayScale(selector);
      const rest = [...steps].find(([, value]) => value === color("secondary"))?.[0];
      const next = [...steps.keys()]
        .filter((step) => rest !== undefined && step > rest)
        .sort((a, b) => a - b)[0];
      if (rest === undefined || next === undefined)
        throw new Error(`${selector}: no step above --secondary`);
      const floor = ratio(color("secondary"), steps.get(next) as string);
      const failures = ON_SELECTED.flatMap(({ part, utility }) => {
        const token = /-([a-z-]+)$/.exec(utility)?.[1] ?? "";
        const measured = ratio(color(token), color("selected"));
        return measured < floor
          ? [`  ${part} (--${token}) on --selected: ${measured.toFixed(3)} < ${floor.toFixed(3)}`]
          : [];
      });
      expect(failures.join("\n")).toBe("");
    });
  }

  it("a focus ring and a hover each take a value no edge already holds", () => {
    // A ring equal to the border shows no focus. A hover equal to a separator reads as an edge.
    for (const [theme, selector] of THEMES.map(({ name, selector }) => [name, selector] as const)) {
      const values = tokens(selector);
      const same = (a: string, b: string) =>
        values.get(a) !== undefined && values.get(a) === values.get(b);
      const pairs: [string, string][] = [
        ["ring", "input"],
        ...[...values.keys()]
          .filter((name) => name.endsWith("-hover"))
          .flatMap((hover): [string, string][] => [
            [hover, "border"],
            [hover, "input"],
          ]),
      ];
      expect(
        pairs.filter(([a, b]) => same(a, b)).map(([a, b]) => `${theme}: --${a} = --${b}`),
      ).toEqual([]);
    }
  });

  it("computes a ratio the way WCAG does", () => {
    // The control: a broken conversion would otherwise pass every assertion below.
    expect(ratio("oklch(1 0 0)", "oklch(0 0 0)")).toBeCloseTo(21, 0);
    expect(ratio("oklch(1 0 0)", "oklch(1 0 0)")).toBeCloseTo(1, 2);
  });

  it("initials clear 4.5:1 on all eight avatar backgrounds", () => {
    // The avatar tokens live in `:root` only, so this runs once.
    const t = tokens(":root");
    const foreground = t.get("color-avatar-foreground");
    if (!foreground) throw new Error(":root declares no --color-avatar-foreground");

    const failures: string[] = [];
    for (let n = 1; n <= 8; n++) {
      const background = t.get(`color-avatar-${n}`);
      if (!background) throw new Error(`:root declares no --color-avatar-${n}`);
      const measured = ratio(foreground, background);
      if (measured < 4.5) failures.push(`  avatar-${n}: ${measured.toFixed(2)}`);
    }
    expect(failures.join("\n")).toBe("");
  });

  const surfaces = THEMES;

  /** The page and each elevation above it. */
  const SURFACES = ["background", "card", "popover", "surface-modal"];

  /** Each role has a surface, `-foreground` on it, and `-text` for neutral surfaces. */
  const ROLES = ["destructive", "success", "warning", "info"] as const;

  /**
   * Each `--color-X` that has a `--color-X-foreground`, plus its `-hover`, which carries the same text.
   * Read from the stylesheet, so a new pair is measured here.
   */
  const PAIRS = (() => {
    const mapped = new Set<string>();
    CSS.walkDecls(/^--color-/, ({ prop, value }) => {
      const token = prop.slice("--color-".length);
      if (value === `var(--${token})`) mapped.add(token);
    });
    return [...mapped]
      .filter((token) => mapped.has(`${token}-foreground`))
      .flatMap((surface) =>
        [surface, `${surface}-hover`]
          .filter((painted) => mapped.has(painted))
          .map((painted) => ({ surface: painted, text: `${surface}-foreground` })),
      );
  })();

  it("reads every surface and its text from @theme", () => {
    // The control: a scan that read no pair would pass every theme.
    const read = PAIRS.map(({ surface, text }) => `${text} on ${surface}`);
    for (const pair of [
      "primary-foreground on primary",
      "primary-foreground on primary-hover",
      "secondary-foreground on secondary-hover",
      "accent-foreground on accent",
      "card-foreground on card",
      ...ROLES.map((role) => `${role}-foreground on ${role}`),
    ])
      expect(read).toContain(pair);
  });

  for (const { name, selector } of surfaces) {
    it(`${name}: every surface's text clears 4.5:1 on it`, () => {
      const t = tokens(selector);
      const failures: string[] = [];
      for (const { surface, text } of PAIRS) {
        const [a, b] = [t.get(text), t.get(surface)];
        if (!a || !b) throw new Error(`${selector} lacks --${text} or --${surface}`);
        const measured = ratio(a, b);
        if (measured < 4.5) failures.push(`  --${text} on --${surface}: ${measured.toFixed(2)}`);
      }
      expect(failures.join("\n")).toBe("");
    });

    it(`${name}: the scrim takes a fifth of the luminance of the page and of a card`, () => {
      // A scrim of the page's own darkest step dims nothing on a dark page.
      const t = tokens(selector);
      const scrim = t.get("overlay");
      if (!scrim || alphaOf(scrim) === 1)
        throw new Error(`${selector} declares no --overlay at an opacity`);
      const failures: string[] = [];
      for (const surfaceToken of ["background", "card"]) {
        const surface = t.get(surfaceToken);
        if (!surface) throw new Error(`${selector} declares no --${surfaceToken}`);
        const drop = 1 - luminanceOver(scrim, surface) / luminance(surface);
        if (drop < 0.2) failures.push(`  over --${surfaceToken}: ${(drop * 100).toFixed(1)}%`);
      }
      expect(failures.join("\n")).toBe("");
    });
  }

  for (const { name, selector } of surfaces) {
    for (const role of ROLES) {
      it(`${name}: ${role} text clears 4.5:1 on every surface it sits on`, () => {
        // Every level, not just the page: in dark mode each level is lighter, which lowers contrast.
        const t = tokens(selector);
        const value = t.get(`${role}-text`);
        if (!value) throw new Error(`${selector} declares no --${role}-text`);
        for (const surfaceToken of SURFACES) {
          const surface = t.get(surfaceToken);
          if (!surface) throw new Error(`${selector} declares no --${surfaceToken}`);
          expect(
            verdict(`${name} --${role}-text on ${surfaceToken}`, ratio(value, surface), 4.5),
          ).toBe(`${name} --${role}-text on ${surfaceToken}: clears`);
        }
      });
    }

    it(`${name}: body and muted text clear 4.5:1 on the page and every level above it`, () => {
      const t = tokens(selector);
      const failures: string[] = [];
      for (const surfaceToken of SURFACES) {
        const surface = t.get(surfaceToken);
        if (!surface) throw new Error(`${selector} declares no --${surfaceToken}`);
        for (const token of ["foreground", "muted-foreground"]) {
          const value = t.get(token);
          if (!value) throw new Error(`${selector} declares no --${token}`);
          const measured = ratio(value, surface);
          if (measured < 4.5)
            failures.push(`  --${token} on --${surfaceToken}: ${measured.toFixed(2)}`);
        }
      }
      expect(failures.join("\n")).toBe("");
    });
  }
  for (const { name, scheme, selector } of surfaces) {
    it(`${name}: muted text clears 4.5:1 on the surfaces it is painted on`, () => {
      // Muted text also sits on `bg-accent` under the pointer and on `bg-muted` or `bg-secondary`.
      const t = tokens(selector);
      const text = t.get("muted-foreground");
      if (!text) throw new Error(`${selector} declares no --muted-foreground`);
      for (const surfaceToken of [...SURFACES, "accent", "muted", "secondary"]) {
        const surface = t.get(surfaceToken);
        if (!surface) throw new Error(`${selector} declares no --${surfaceToken}`);
        expect(verdict(`${name} on ${surfaceToken}`, ratio(text, surface), 4.5)).toBe(
          `${name} on ${surfaceToken}: clears`,
        );
      }
    });

    it(`${name}: a focused menu or select option is marked by more than its 1.1:1 tint`, () => {
      // Base UI's highlight shows only `data-highlighted:bg-accent`, about 1.1:1.
      // So the option also takes a `--ring` outline, which must clear 3:1: on every focus, or on
      // the keyboard's alone (`focus-visible:`), the pointer's highlight being under the pointer.
      const t = tokens(selector);
      const ring = t.get("ring");
      const popover = t.get("popover");
      if (!ring || !popover) throw new Error(`${selector} lacks --ring or --popover`);
      expect(verdict(`${name} ring on popover`, ratio(ring, popover), 3)).toBe(
        `${name} ring on popover: clears`,
      );
      for (const option of focusTintedItems()) {
        expect(
          `${option.file}: ${/(?:focus|focus-visible|data-highlighted):outline-ring/.test(option.classes) ? "outlined" : "tint only"}`,
        ).toBe(`${option.file}: outlined`);
      }
    });

    it(`${name}: every focus ring clears 3:1 at the opacity it is painted`, () => {
      // `ring-ring/50` paints the ring at half strength, below what the token alone clears.
      const t = tokens(selector);
      const failures: string[] = [];
      for (const ring of focusRings(scheme)) {
        const color = t.get(ring.token);
        if (!color) throw new Error(`${selector} declares no --${ring.token}`);
        for (const surfaceToken of ["background", "card"]) {
          const surface = t.get(surfaceToken);
          if (!surface) continue;
          const measured = ratioOver(surface, color, surface, ring.share);
          if (measured < 3)
            failures.push(
              `  ${ring.file}: ${ring.utility} on ${surfaceToken} ${measured.toFixed(2)}`,
            );
        }
      }
      expect(failures.join("\n")).toBe("");
    });
  }

  /**
   * SC 1.4.11 parts, each measured as painted: the utility at its alpha, over the control's fill.
   * Each utility is checked against the primitives that paint it.
   */
  const NON_TEXT: {
    part: string;
    files: string[];
    light: { mark: string; fill?: string };
    dark: { mark: string; fill?: string };
  }[] = [
    // Every field takes its look from `field-surface.ts`. Its edge at rest is not held here: a
    // soft line, the owner's choice (2026-12-09), darker than 3:1 under the pointer and in focus.
    {
      part: "a field's bottom line in error",
      files: ["field-surface.ts"],
      // `--destructive` is a dark surface for white text, so the line takes the role's text colour.
      light: { mark: "aria-invalid:border-destructive-text", fill: "bg-input-fill" },
      dark: { mark: "aria-invalid:border-destructive-text", fill: "bg-input-fill" },
    },
    {
      part: "a checkbox's and a radio's border",
      files: ["checkbox.tsx", "radio-group.tsx"],
      light: { mark: "border-input" },
      dark: { mark: "border-input", fill: "bg-input-fill" },
    },
    {
      part: "a switch's unchecked track",
      files: ["switch.tsx"],
      light: { mark: "data-unchecked:bg-input" },
      dark: { mark: "dark:data-unchecked:bg-input" },
    },
    {
      part: "the focus ring",
      files: [
        "field-surface.ts",
        "button.tsx",
        "checkbox.tsx",
        "radio-group.tsx",
        "switch.tsx",
        "toggle.tsx",
      ],
      light: { mark: "focus-visible:ring-ring" },
      dark: { mark: "focus-visible:ring-ring" },
    },
  ];

  /** A control also sits on these. In the dark theme they are the lightest, where a border loses most. */
  const COMPONENT_BACKGROUNDS = ["secondary", "muted", "accent", "selected"];

  /** `dark:bg-input-fill` gives `input-fill`. */
  function paintOf(utility: string): string {
    const hit = /(?:^|:)(?:border|ring|bg)-([a-z-]+)$/.exec(utility);
    if (!hit?.[1]) throw new Error(`${utility} paints no colour token`);
    return hit[1];
  }

  for (const { name, scheme, selector } of surfaces) {
    it(`${name}: every control's boundary, error, focus ring and track clear 3:1 on each surface`, () => {
      const t = tokens(selector);
      const color = (token: string) => {
        const value = t.get(token);
        if (!value) throw new Error(`${selector} declares no --${token}`);
        return value;
      };
      const failures: string[] = [];
      for (const { part, ...themes } of NON_TEXT) {
        const { mark, fill } = themes[scheme];
        for (const surfaceToken of [...SURFACES, ...COMPONENT_BACKGROUNDS]) {
          const surface = color(surfaceToken);
          const under = fill ? paintOf(fill) : undefined;
          const measured = ratio(
            composite(color(paintOf(mark)), under ? composite(color(under), surface) : surface),
            surface,
          );
          if (measured < 3)
            failures.push(`  ${part} (${mark}) on --${surfaceToken}: ${measured.toFixed(2)}`);
        }
      }
      expect(failures.join("\n")).toBe("");
    });
  }

  /**
   * Only its fill tells a pressed toggle from an unpressed one.
   * So the fill clears 3:1 on every surface, including the unpressed hover (`--muted`).
   */
  const TOGGLE = toggleVariants().split(/\s+/);
  const pressed = (state: string) => {
    const prefix = `data-pressed:${state}-`;
    return TOGGLE.find((name) => name.startsWith(prefix))?.slice(prefix.length);
  };

  for (const { name, selector } of surfaces) {
    it(`${name}: a pressed toggle's fill clears 3:1 on each surface, its text 4.5:1 on it`, () => {
      const t = tokens(selector);
      const failures: string[] = [];
      const color = (state: string) => {
        const value = t.get(pressed(state) ?? "");
        if (!value) failures.push(`  toggle.tsx: no data-pressed:${state}- of a token`);
        return value;
      };
      const [fill, hovered, text, hoverText] = [
        color("bg"),
        color("hover:bg"),
        color("text"),
        color("hover:text"),
      ];
      for (const surfaceToken of [...SURFACES, ...COMPONENT_BACKGROUNDS]) {
        const surface = t.get(surfaceToken);
        if (!surface) throw new Error(`${selector} declares no --${surfaceToken}`);
        const measured = fill ? ratio(fill, surface) : 0;
        if (fill && measured < 3)
          failures.push(`  its fill on --${surfaceToken}: ${measured.toFixed(2)}`);
      }
      for (const [shown, under, label] of [
        [text, fill, "fill"],
        [hoverText, hovered, "hover"],
      ] as const) {
        if (!under || !shown) {
          failures.push(`  no text or fill read for its ${label}`);
          continue;
        }
        const measured = ratio(shown, under);
        if (measured < 4.5) failures.push(`  its text on its ${label}: ${measured.toFixed(2)}`);
      }
      expect(failures.join("\n")).toBe("");
    });
  }

  /**
   * The fill stands about 1.1:1 off the page, so the bottom line identifies the field.
   * The fill is opaque and the same in every state, so it is the one fill measured.
   */
  for (const { name, selector } of surfaces) {
    it(`${name}: a field's indicator, text, placeholder and states clear their floors on every surface it sits on`, () => {
      const t = tokens(selector);
      const read = (token: string) => {
        const value = t.get(token);
        if (!value) throw new Error(`${selector} declares no --${token}`);
        return value;
      };
      const fill = read("input-fill");
      const failures: string[] = [];
      if (alphaOf(fill) !== 1) failures.push(`  --input-fill is translucent (${fill})`);
      const under = [...SURFACES, "selected"];
      const pairs: [string, number, "fill" | "surface"][] = [
        ["input", 3, "fill"],
        ["input", 3, "surface"],
        ["muted-foreground", 3, "fill"],
        ["primary", 3, "fill"],
        ["destructive-text", 3, "fill"],
        ["foreground", 4.5, "fill"],
        ["muted-foreground", 4.5, "fill"],
        ["destructive-text", 4.5, "fill"],
        ["foreground", 4.5, "surface"],
        ["destructive-text", 4.5, "surface"],
      ];
      for (const [token, floor, on] of pairs) {
        for (const surfaceToken of under) {
          const surface = read(surfaceToken);
          const measured =
            on === "fill" ? ratioOver(read(token), fill, surface) : ratio(read(token), surface);
          const where = on === "fill" ? `the fill on --${surfaceToken}` : `--${surfaceToken}`;
          if (measured < floor)
            failures.push(`  --${token} on ${where}: ${measured.toFixed(2)} < ${floor}`);
        }
      }
      expect(failures.join("\n")).toBe("");
    });
  }

  // A tint is translucent, so it is measured at its alpha over the page and over a card.
  for (const { name, selector } of surfaces) {
    for (const role of ROLES) {
      it(`${name}: ${role} text clears 4.5:1 on the ${role} tint`, () => {
        const t = tokens(selector);
        const text = t.get(`${role}-text`);
        const tints = [`${role}-tint`, `${role}-tint-hover`].filter((tint) => t.has(tint));
        if (!text || !tints.includes(`${role}-tint`))
          throw new Error(`${selector} lacks --${role}-text or --${role}-tint`);
        for (const surface of ["background", "card"]) {
          const under = t.get(surface);
          if (!under) throw new Error(`${selector} lacks --${surface}`);
          for (const tint of tints) {
            const label = `${name} --${tint} on --${surface}`;
            const measured = ratioOver(text, t.get(tint) ?? "", under);
            expect(verdict(label, measured, 4.5)).toBe(`${label}: clears`);
          }
        }
      });
    }
  }

  for (const { name, selector } of surfaces) {
    it(`${name}: the sidebar's text, its current link and its focus ring clear their ratios`, () => {
      const t = tokens(selector);
      const failures: string[] = [];
      for (const [text, surface, floor] of [
        ["sidebar-foreground", "sidebar", 4.5],
        ["sidebar-accent-foreground", "sidebar-accent", 4.5],
        ["sidebar-primary-foreground", "sidebar-primary", 4.5],
        ["sidebar-ring", "sidebar", 3],
        ["sidebar-ring", "sidebar-accent", 3],
      ] as const) {
        const [a, b] = [t.get(text), t.get(surface)];
        if (!a || !b) throw new Error(`${selector} lacks --${text} or --${surface}`);
        const measured = ratio(a, b);
        if (measured < floor) failures.push(`  --${text} on --${surface}: ${measured.toFixed(2)}`);
      }
      expect(failures.join("\n")).toBe("");
    });
  }

  /**
   * A toast is the popover's surface, its text the popover's: what tells a
   * success from a warning is its icon, in the role's `-text`, read from
   * `ui/toaster.tsx`, which clears 3:1 on the popover (WCAG 1.4.11).
   */
  const TOAST_ROLES = {
    success: "success",
    info: "info",
    warning: "warning",
    error: "destructive",
  };

  for (const { name, selector } of surfaces) {
    for (const [type, role] of Object.entries(TOAST_ROLES)) {
      it(`${name}: a ${type} toast's icon is painted from --${role}-text and clears 3:1`, () => {
        const icon = new RegExp(`${type}: <\\w+ className="text-([\\w-]+)"`).exec(TOAST)?.[1];
        expect(`${type}: ${icon}`).toBe(`${type}: ${role}-text`);
        const t = tokens(selector);
        const color = t.get(icon ?? "");
        const popover = t.get("popover");
        if (!color || !popover) throw new Error(`${selector} lacks --${icon} or --popover`);
        expect(verdict(`${name} ${type}`, ratio(color, popover), 3)).toBe(
          `${name} ${type}: clears`,
        );
      });
    }
  }
});
