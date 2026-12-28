import { describe, expect, it } from "bun:test";
import { filesIn, read } from "@app/testing/files";
import { ROOT } from "@app/tooling/lib";
import { __unstable__loadDesignSystem } from "@tailwindcss/node";
import { Scanner } from "@tailwindcss/oxide";
import fc from "fast-check";
import ts from "typescript";

/**
 * No line separates: spacing, weight,
 * size and a fill step do. A line is drawn only where it says something —
 * a focus, a checked state, an error, a dense table's rows, a control whose
 * edge is its only boundary, a field's bottom line, what floats — and only
 * through a named utility of `globals.css`, in the files that utility is
 * for. Any other line is refused, however it is written.
 *
 * Tailwind decides what a class draws, not a list of names here: oxide's
 * scanner, the extractor Tailwind runs, finds every candidate in the
 * sources — in a string, a template, a `cva` object, across lines — and the
 * design system of `globals.css` turns each into the CSS Tailwind would
 * write, every variant and arbitrary value resolved. A rule is a line when
 * it sets a border or an outline width above zero, a shadow or a ring with
 * a layer of no blur and a spread or an offset, or a box at most 2px high
 * or wide. Stylesheets, inline styles and separator elements are read too.
 *
 * Not seen: a `style` object built elsewhere and passed by name, an SVG
 * `stroke` (the chart's grid, data), a rule an image or an icon draws.
 */

/** Each named line, what it says and the files it is for. */
const NAMED_LINES: Record<string, { says: string; in: readonly string[] }> = {
  "focus-ring": { says: "the focus, and a control's ring in error", in: ["*"] },
  "field-indicator": {
    says: "a text field's outline, which identifies it (1.4.11)",
    in: ["components/ui/field-surface.ts"],
  },
  "control-edge": {
    says: "a control's only boundary (1.4.11), or a choice checked or focused",
    in: [
      "components/ui/checkbox.tsx",
      "components/ui/radio-group.tsx",
      "components/ui/switch.tsx",
      "components/ui/field.tsx",
    ],
  },
  "focus-outline": {
    says: "the focused option of a menu, a select's list or a combobox's",
    in: [
      "components/ui/command.tsx",
      "components/ui/dropdown-menu.tsx",
      "components/ui/select.tsx",
    ],
  },
  "swatch-edge": {
    says: "a colour or a board's picture shown as it is, which may be the surface's own",
    in: [
      "components/swatch.tsx",
      "components/ui/color-picker.tsx",
      "modules/boards/components/project-boards.tsx",
    ],
  },
  "swatch-ring": {
    says: "the colour chosen among the swatches, ringed in its own",
    in: ["components/ui/color-picker.tsx"],
  },
  "choice-ring": {
    says: "the proposal a client prefers (PRP-20), a reference chosen and what is kept of it (STA-05)",
    in: [
      "components/references/keep-view.tsx",
      "components/references/reference-wall.tsx",
      "modules/proposals/components/client-proposals.tsx",
    ],
  },
  "follow-halo": {
    says: "the board edged all around in the colour of the person followed (BRD-44)",
    in: ["modules/boards/components/board-follow.tsx"],
  },
  "follow-ring": {
    says: "the avatar of the person followed, ringed in their colour (BRD-44)",
    in: ["modules/boards/components/board-presence.tsx"],
  },
  "agent-halo": {
    says: "the screen an agent is drawing, edged in that agent's colour",
    in: ["modules/boards/components/agent-light.tsx"],
  },
  "element-outline": {
    says: "an element of a screen's page under the pointer or selected, and what holds it (BRD-50)",
    in: ["modules/boards/engine/element-outlines.ts"],
  },
  "table-rule": { says: "a dense table's row", in: ["components/ui/table.tsx"] },
  "tab-indicator": { says: "the chosen tab", in: ["components/ui/tabs.tsx"] },
  "rail-line": {
    says: "the sidebar's rail under the pointer",
    in: ["components/ui/sidebar.tsx"],
  },
  "button-outline": {
    says: "a button drawn by its outline, which its owner asked for: the settings at the sidebar's foot",
    in: ["app/[locale]/(app)/_components/app-sidebar.tsx"],
  },
  "glass-material": {
    says: "the light on the rim of a glass surface, in the one preset that asks for it",
    in: [],
  },
  "sidebar-surface": {
    says: "the app's sidebar over the page, whose glass has a rim",
    in: ["components/ui/sidebar.tsx"],
  },
  "board-surface": { says: "what stands over a board, whose glass has a rim", in: ["*"] },
  "panel-surface": { says: "a panel over a board, whose glass has a rim", in: ["*"] },
  "clear-surface": {
    says: "the prototype's pane, which the board shows through and only its rim says (PRO-27)",
    in: ["modules/boards/components/play-beside.tsx"],
  },
  "overlay-surface": {
    says: "the edge that carries a menu's or a popover's layering, no fill step being free",
    in: [
      "components/ui/dropdown-menu.tsx",
      "components/ui/popover.tsx",
      "components/ui/select.tsx",
      "components/ui/toaster.tsx",
      "components/analytics-consent.tsx",
      "components/desktop-hand-off.tsx",
    ],
  },
  "modal-surface": {
    says: "the edge that carries a dialog's, a sheet's or the settings' layering",
    in: [
      "app/[locale]/(app)/settings/_components/settings-surface.tsx",
      "components/ui/alert-dialog.tsx",
      "components/ui/bottom-sheet.tsx",
      "components/ui/command.tsx",
      "components/ui/dialog.tsx",
      "components/ui/sheet.tsx",
    ],
  },
};

const INSTEAD =
  "separate by spacing (gap-*, --spacing-*), weight or a fill step; a line that says something takes a named utility of globals.css";

const CSS_PATH = "apps/web/src/app/globals.css";
const designSystem = await __unstable__loadDesignSystem(await read(CSS_PATH), {
  base: `${ROOT}/apps/web/src/app`,
});

/** The utility a candidate names, its variants and importance removed. */
function utilityOf(candidate: string): string {
  let depth = 0;
  let start = 0;
  for (let at = 0; at < candidate.length; at++) {
    const char = candidate[at];
    if (char === "[" || char === "(") depth++;
    else if (char === "]" || char === ")") depth--;
    else if (char === ":" && depth === 0) start = at + 1;
  }
  return candidate.slice(start).replace(/^!|!$/g, "");
}

/** `text` with every balanced call of `name(` replaced by what `keep` returns for its inside. */
function replaceCalls(text: string, name: string, keep: (inside: string) => string): string {
  let out = "";
  let at = 0;
  while (at < text.length) {
    const found = text.indexOf(`${name}(`, at);
    if (found < 0) break;
    out += text.slice(at, found);
    let depth = 0;
    let end = found + name.length;
    for (; end < text.length; end++) {
      if (text[end] === "(") depth++;
      else if (text[end] === ")" && --depth === 0) break;
    }
    out += keep(text.slice(found + name.length + 1, end));
    at = end + 1;
  }
  return out + text.slice(at);
}

/** A length in px, `--spacing` being 0.25rem; `null` when it is none. */
function pixels(token: string): number | null {
  const spacing = /^calc\(var\(--spacing\)\s*\*\s*(-?[\d.]+)\)$/.exec(token);
  if (spacing) return Number(spacing[1]) * 4;
  const length = /^(-?[\d.]+)(px|rem|em)?$/.exec(token);
  if (!length) return null;
  const value = Number(length[1]);
  return length[2] === "rem" || length[2] === "em" ? value * 16 : value;
}

/** Whether a width value draws: a keyword, or any length above zero in it. */
function positive(value: string): boolean {
  if (/\b(thin|medium|thick)\b/.test(value)) return true;
  return [...value.matchAll(/(-?\d*\.?\d+)(px|rem|em)\b/g)].some((hit) => Number(hit[1]) !== 0);
}

/** Whether a shadow value has a layer of no blur that still shows: a spread or an offset. */
function hardShadow(value: string): boolean {
  // `calc(1px + var(--tw-ring-offset-width))` is a ring's spread; a colour's
  // or a variable's call is no length.
  const flat = replaceCalls(
    replaceCalls(value, "calc", (inside) => /(-?[\d.]+(?:px|rem|em))/.exec(inside)?.[1] ?? "0"),
    "var",
    () => "",
  ).replace(/\b(oklch|rgb|rgba|hsl|hsla|color-mix|oklab)\([^()]*\)/g, "");
  return flat.split(",").some((layer) => {
    const lengths = layer
      .trim()
      .split(/\s+/)
      .map(pixels)
      .filter((length): length is number => length !== null);
    if (lengths.length < 2) return false;
    const [x = 0, y = 0, blur = 0, spread = 0] = lengths;
    return blur === 0 && (spread !== 0 || x !== 0 || y !== 0);
  });
}

const SIDES =
  "(?:-(?:top|right|bottom|left|inline|block|inline-start|inline-end|block-start|block-end|x|y))?";
const BORDER_WIDTH = new RegExp(`^border${SIDES}-width$`);
const BORDER_SHORTHAND = new RegExp(`^border${SIDES}$`);
const SIZE = /^(height|width|min-height|min-width|block-size|inline-size)$/;
const SHADOW = /^(box-shadow|--tw-(?:inset-)?(?:ring-)?shadow|--shadow-[\w-]+)$/;

/** What a declaration draws that is a line, or `null`. */
function lineOf(property: string, value: string): string | null {
  // `!important` changes no drawing: `md:h-0.5!` is a box 2px thin as `h-0.5` is.
  const v = value.trim().replace(/\s*!important$/, "");
  if (BORDER_WIDTH.test(property) && positive(v)) return `${property}: ${v}`;
  if (
    BORDER_SHORTHAND.test(property) &&
    (positive(v) || /\b(solid|dashed|dotted|double)\b/.test(v))
  )
    return /\bnone\b/.test(v) ? null : `${property}: ${v}`;
  if (property === "outline-width" && positive(v)) return `${property}: ${v}`;
  if (property === "outline" && positive(v) && !/\btransparent\b/.test(v)) return `outline: ${v}`;
  if (SHADOW.test(property) && hardShadow(v)) return `${property}: ${v}`;
  if (SIZE.test(property)) {
    const length = pixels(v);
    if (length !== null && length > 0 && length <= 2) return `${property}: ${v}`;
  }
  return null;
}

/** Every declaration of a stylesheet's text, `@property` blocks set aside. */
function declarations(css: string): [string, string][] {
  const body = css.replace(/@property[^{]*\{[^}]*\}/g, "");
  return [...body.matchAll(/(--[\w-]+|[a-z-]+)\s*:\s*([^;{}]+);/g)].map(
    (hit) => [hit[1] ?? "", hit[2] ?? ""] as [string, string],
  );
}

/** What a class draws that is a line, as Tailwind writes it, or `null`. */
const verdicts = new Map<string, string | null>();
function linesOf(candidates: readonly string[]): (string | null)[] {
  const fresh = [...new Set(candidates.filter((candidate) => !verdicts.has(candidate)))];
  const css = designSystem.candidatesToCss(fresh);
  fresh.forEach((candidate, at) => {
    const rule = css[at];
    // A box clipped to nothing (`sr-only`) is read by a screen reader and
    // drawn by no one.
    const hidden = rule ? /clip-path:\s*inset\(50%\)|clip:\s*rect\(0/.test(rule) : false;
    const drawn =
      rule && !hidden
        ? declarations(rule)
            .map(([property, value]) => lineOf(property, value))
            .filter((line): line is string => line !== null)
        : [];
    verdicts.set(candidate, drawn[0] ?? null);
  });
  return candidates.map((candidate) => verdicts.get(candidate) ?? null);
}

/** Whether a named line may stand in `path` (relative to `apps/web/src/`). */
function namedHere(name: string, path: string): boolean {
  return (NAMED_LINES[name]?.in ?? []).some((allowed) =>
    allowed === "*"
      ? true
      : allowed.endsWith("/*")
        ? path.startsWith(allowed.slice(0, -1))
        : allowed === path,
  );
}

/** The source with its comments blanked, its offsets kept: a comment's "border" is prose. */
function withoutComments(text: string, path: string): string {
  if (path.endsWith(".css"))
    return text.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "));
  // Parsed, not scanned: a scanner alone reads JSX text's apostrophes as
  // strings. Every token's leading and trailing trivia holds the comments.
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const ranges: ts.CommentRange[] = [];
  const visit = (node: ts.Node) => {
    ranges.push(...(ts.getLeadingCommentRanges(text, node.getFullStart()) ?? []));
    ranges.push(...(ts.getTrailingCommentRanges(text, node.getEnd()) ?? []));
    for (const child of node.getChildren(file)) visit(child);
  };
  visit(file);
  let out = text;
  for (const { pos, end } of ranges)
    out = out.slice(0, pos) + out.slice(pos, end).replace(/[^\n]/g, " ") + out.slice(end);
  return out;
}

const lineAt = (text: string, offset: number) => text.slice(0, offset).split("\n").length;

/**
 * Whether a candidate is the name of a component's variant, no class: a
 * string that is nothing but the value of a `variant` prop
 * (`variant="outline"`), or a key of a `cva()` variants object
 * (`outline: "…"`). The kit's button keeps its `outline` variant's name for
 * its callers.
 */
function variantName(text: string, candidate: string, position: number): boolean {
  const before = text.slice(Math.max(0, position - 120), position);
  const after = text.slice(position + candidate.length, position + candidate.length + 2);
  const quoted = /(["'`])$/.exec(before)?.[1];
  if (quoted && after.startsWith(quoted)) return VARIANT_VALUE.some((form) => form.test(before));
  // An object's key, unquoted, wherever it stands on its line: a map Biome
  // keeps on one line (`{ outline: "…", ring: "…" }`) names its keys so too.
  return /(?:^|[\s{,])$/.test(before) && /^:\s/.test(after);
}

/**
 * Where a string is the direct value of `variant`, what precedes it: right
 * after `variant=` or `variant:`, either branch of a ternary right after it,
 * or an entry of a list of names. Never a value further on in an object
 * (`{ variant: { ghost: "border" } }`, `{ variant: "ghost", className: "ring" }`).
 */
const VARIANT_VALUE = [
  /\bvariant\s*(?:=\s*\{?|:)\s*["'`]$/,
  /\bvariant\s*(?:=\s*\{|:)\s*[^"'`;,{}<>:?]*\?\s*["'`]$/,
  /\bvariant\s*(?:=\s*\{|:)\s*[^"'`;,{}<>:?]*\?\s*["'`][\w-]*["'`]\s*:\s*["'`]$/,
  /\bvariant\s*:\s*\[(?:\s*["'`][\w-]*["'`]\s*,)*\s*["'`]$/,
];

/** Every refused line of one source, `path` relative to `apps/web/src/`. */
function refusedIn(path: string, source: string): string[] {
  const text = withoutComments(source, path);
  const extension = path.split(".").pop() ?? "";
  const refused: string[] = [];
  const say = (at: number, what: string) => refused.push(`  ${path}:${lineAt(text, at)} ${what}`);

  const classify = (found: { candidate: string; position: number }[]) => {
    const named = found.filter(({ candidate }) => Object.hasOwn(NAMED_LINES, utilityOf(candidate)));
    for (const { candidate, position } of named) {
      const name = utilityOf(candidate);
      if (!namedHere(name, path))
        say(position, `${candidate}: ${name} is for ${NAMED_LINES[name]?.says}`);
    }
    const rest = found.filter(({ candidate }) => !Object.hasOwn(NAMED_LINES, utilityOf(candidate)));
    linesOf(rest.map(({ candidate }) => candidate)).forEach((line, at) => {
      const hit = rest[at];
      if (line && hit) say(hit.position, `${hit.candidate} draws ${line}; ${INSTEAD}`);
    });
  };

  if (extension === "css") {
    // A named utility's own block draws its line; every other declaration,
    // and each class an `@apply` names, is read.
    let css = text;
    for (const name of Object.keys(NAMED_LINES))
      css = css.replace(
        new RegExp(`@utility ${name}\\s*\\{`),
        (open) => `${open.replace(/./g, " ")}{/*named*/`,
      );
    const blocks = [...css.matchAll(/\{\/\*named\*\/([^{}]*(?:\{[^{}]*\}[^{}]*)*)\}/g)];
    let read = css;
    for (const block of blocks)
      read = read.replace(block[0], (whole) => whole.replace(/[^\n]/g, " "));
    for (const hit of read.matchAll(/(--[\w-]+|[a-z-]+)\s*:\s*([^;{}]+);/g)) {
      const line = lineOf(hit[1] ?? "", hit[2] ?? "");
      if (line) say(hit.index ?? 0, `${line}; ${INSTEAD}`);
    }
    for (const hit of read.matchAll(/@apply\s+([^;]+);/g)) {
      const base = (hit.index ?? 0) + hit[0].indexOf(hit[1] ?? "");
      classify(
        (hit[1] ?? "")
          .split(/\s+/)
          .filter(Boolean)
          .map((candidate) => ({ candidate, position: base })),
      );
    }
    // Sonner draws its toast's edge in its own stylesheet, from these: each
    // reads its toast's own fill, so no edge shows.
    for (const hit of read.matchAll(/--(normal|success|info|warning|error)-border:\s*([^;]+);/g))
      if (hit[2]?.trim() !== `var(--${hit[1]}-bg)`)
        say(hit.index ?? 0, `--${hit[1]}-border is not its toast's fill, var(--${hit[1]}-bg)`);
    return refused;
  }

  // oxide's positions count the string's characters, as JavaScript does.
  classify(
    new Scanner({ sources: [] })
      .getCandidatesWithPositions({ content: text, extension })
      .filter(({ candidate, position }) => !variantName(text, candidate, position)),
  );

  // A sticky bar's elevation at rest: a shadow under a bar of the page's own
  // fill, with nothing scrolling under it, reads as the rule it replaced. Its
  // shadow shows while something scrolls under it alone: `scroll-shadow`,
  // or a state's variant, `data-stuck:shadow-raised`.
  for (const hit of text.matchAll(/(["'`])((?:(?!\1)[^\n])*)\1/g)) {
    const classes = (hit[2] ?? "").split(/\s+/);
    if (
      classes.includes("sticky") &&
      classes.some((name) => /^shadow-(?:raised|overlay|modal)$/.test(name))
    )
      say(
        hit.index ?? 0,
        "a sticky bar's shadow at rest reads as a rule under it: scroll-shadow, or data-stuck:shadow-raised while something scrolls under it",
      );
  }

  for (const hit of text.matchAll(/\bstyle=\{\{([\s\S]*?)\}\}/g))
    for (const key of (hit[1] ?? "").matchAll(
      /\b(border(?:Top|Bottom|Left|Right|Inline|Block|Start|End)?(?:Width|Style)?|outline(?:Width|Style)?|boxShadow)\s*:/g,
    ))
      say((hit.index ?? 0) + (key.index ?? 0), `an inline style writes ${key[1]}; ${INSTEAD}`);
  // A box 2px thin or less in an inline style, read as a stylesheet's is.
  for (const hit of text.matchAll(/\bstyle=\{\{([\s\S]*?)\}\}/g))
    for (const size of (hit[1] ?? "").matchAll(
      /\b(height|width|minHeight|minWidth)\s*:\s*(?:(\d*\.?\d+)\b(?!\s*["'`%])|["'`](\d*\.?\d+px)["'`])/g,
    )) {
      const property = (size[1] ?? "").replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
      const value = size[2] !== undefined ? `${size[2]}px` : (size[3] ?? "");
      if (lineOf(property, value))
        say(
          (hit.index ?? 0) + (size.index ?? 0),
          `an inline style writes ${size[1]}: ${size[2] ?? size[3]}; ${INSTEAD}`,
        );
    }
  for (const hit of text.matchAll(/<hr\b|createElement\(\s*["'`]hr["'`]/g))
    say(hit.index ?? 0, `${hit[0]} draws a rule; ${INSTEAD}`);
  for (const hit of text.matchAll(/<\/?([A-Z][\w.]*)/g)) {
    const name = hit[1] ?? "";
    const last = name.split(".").pop() ?? "";
    if (last !== "BreadcrumbSeparator" && /^(Separator|Divider)|(Separator|Divider)$/.test(last))
      say(hit.index ?? 0, `<${name}> draws a rule; ${INSTEAD}`);
  }
  return refused;
}

const SOURCES = await filesIn("apps/web/src/**/*.{ts,tsx,css}");

describe("a line is drawn only where it says something", () => {
  it("refuses each way a line can be written, and lets a named line pass where it is for", () => {
    const tsx = [
      // Tailwind's spellings a matcher of names misses (round 0).
      `const a = "shadow-[0_0_0_1px_var(--sidebar-border)]";`,
      `const b = "ring";`,
      `const c = "outline";`,
      `const d = "[border-bottom:1px_solid]";`,
      `const e = "[box-shadow:0_0_0_1px_red]";`,
      `const f = "border-[1px]";`,
      `const g = "h-0.5";`,
      `const h = "h-[2px]";`,
      `const i = "size-px";`,
      `const j = "md:hover:border-t-2 divide-y inset-ring after:h-px !border";`,
      // Across lines, and in a template literal.
      `const k = cn("flex gap-2",\n  "border-b");`,
      "const l = `p-2 ${x} border-l`;",
      `const m = <div style={{ boxShadow: "0 0 0 1px red", padding: 4 }} />;`,
      `const n = <hr />;`,
      `const o = React.createElement("hr");`,
      `const p = <><DropdownMenuSeparator /><Divider /></>;`,
      // A class beside a variant's name is no variant's name (review, 2).
      `const r = cva("flex", { variants: { variant: { ghost: "border" } } });`,
      `const s = [{ variant: "ghost", className: "ring" }];`,
      // A thin box in an inline style (review, 3).
      `const t = <div style={{ height: 1, background: "var(--border)" }} />;`,
      `const q = "table-rule";`,
    ].join("\n");
    const refused = refusedIn("components/planted.tsx", tsx);
    for (const spelling of [
      "shadow-[0_0_0_1px_var(--sidebar-border)]",
      ":2 ring ",
      ":3 outline ",
      "[border-bottom:1px_solid]",
      "[box-shadow:0_0_0_1px_red]",
      "border-[1px]",
      "h-0.5",
      "h-[2px]",
      "size-px",
      "md:hover:border-t-2",
      "divide-y",
      "inset-ring",
      "after:h-px",
      "!border",
      ":12 border-b",
      ":13 border-l",
      "inline style writes boxShadow",
      "<hr draws",
      'createElement("hr"',
      "<DropdownMenuSeparator>",
      "<Divider>",
      "table-rule: table-rule is for",
      "inline style writes height: 1",
    ])
      expect(`${spelling} ${refused.some((line) => line.includes(spelling))}`).toBe(
        `${spelling} true`,
      );

    // A class beside a variant's name, in a `cva` object or a compound
    // variant, is read as a class: one line each.
    for (const planted of [
      `const r = cva("flex", { variants: { variant: { ghost: "border" } } });`,
      `const s = [{ variant: "ghost", className: "ring" }];`,
    ])
      expect(refusedIn("components/variant.tsx", planted)).toHaveLength(1);

    // What floats draws its edge in the files of what floats alone.
    expect(
      refusedIn("components/ui/card.tsx", `const u = "overlay-surface modal-surface";`),
    ).toHaveLength(2);

    // A CSS module, and a stylesheet's `@apply`.
    const css = `.row { border-bottom: 1px solid var(--border); }\n.card { @apply border-b; }\n.ok { border-color: red; outline: 2px solid transparent; }`;
    expect(refusedIn("components/row.module.css", css).length).toBe(2);

    // A sticky bar raised at rest draws a rule; raised while something
    // scrolls under it, or a surface that is not sticky, does not.
    expect(
      refusedIn("components/bar.tsx", `const h = "sticky top-0 bg-background shadow-raised";`),
    ).toHaveLength(1);
    expect(
      refusedIn(
        "components/bar.tsx",
        `const h = "sticky top-0 scroll-shadow";\nconst t = "sticky data-stuck:shadow-raised";\nconst p = "rounded-xl shadow-raised";`,
      ),
    ).toEqual([]);

    // What draws nothing, or names its line where it is for, passes.
    const clean = `const z = "outline-none outline-hidden border-0 border-transparent border-input border-collapse shadow-raised focus-visible:focus-ring bg-border p-2 gap-1 h-4 size-1.5";\nconst y = <BreadcrumbSeparator />;\nconst x = <Button variant="outline" />;\nconst w = buttonVariants({ variant: on ? "default" : "outline" });\nconst v = cva("flex", { variants: { variant: { outline: "bg-secondary", ring: "bg-muted", border: "p-2" } } });`;
    expect(refusedIn("components/clean.tsx", clean)).toEqual([]);
    expect(refusedIn("components/ui/table.tsx", `const r = "table-rule border-border";`)).toEqual(
      [],
    );
    expect(
      refusedIn(
        "components/ui/field-surface.ts",
        `const s = "field-indicator focus-visible:border-primary";`,
      ),
    ).toEqual([]);
  });

  it("reads each class of Tailwind's own list the same under any variant", () => {
    // Tailwind's own list of utilities, not this file's: a generator over
    // the matcher's names could never find what the matcher misses.
    const classes = designSystem
      .getClassList()
      .map(([name]) => name)
      .filter((name) => !Object.hasOwn(NAMED_LINES, name));
    expect(classes.length).toBeGreaterThan(1000);
    const variants = [
      "md:",
      "dark:",
      "hover:",
      "group-hover:",
      "data-[state=open]:",
      "*:",
      "[&>li]:",
      "after:",
      "aria-expanded:",
      "max-md:",
      "has-[>svg]:",
    ];
    const lines = linesOf(classes);
    expect(lines.some(Boolean)).toBe(true);
    fc.assert(
      fc.property(
        fc.nat(classes.length - 1),
        fc.array(fc.constantFrom(...variants), { minLength: 1, maxLength: 3 }),
        fc.boolean(),
        (at, chain, important) => {
          const bare = classes[at] ?? "";
          const spelled = `${chain.join("")}${bare}${important ? "!" : ""}`;
          return Boolean(linesOf([spelled])[0]) === Boolean(lines[at]);
        },
      ),
      { seed: 20261124, numRuns: 500 },
    );
  });

  it("classifies with the Tailwind the build compiles with, one exact version for all", async () => {
    // An older design system than the build's would compile an unknown class
    // to nothing, which passes: the check's packages and the build's are one.
    const PACKAGES = [
      "tailwindcss",
      "@tailwindcss/postcss",
      "@tailwindcss/node",
      "@tailwindcss/oxide",
    ];
    const manifest = JSON.parse(await read("apps/web/package.json")) as {
      devDependencies: Record<string, string>;
    };
    const declared = PACKAGES.map((name) => manifest.devDependencies[name] ?? "missing");
    const installed = await Promise.all(
      PACKAGES.map(async (name) => {
        const path = Bun.resolveSync(`${name}/package.json`, `${ROOT}/apps/web`);
        return (JSON.parse(await Bun.file(path).text()) as { version: string }).version;
      }),
    );
    expect(declared.every((range) => /^\d+\.\d+\.\d+$/.test(range))).toBe(true);
    expect(new Set([...declared, ...installed]).size).toBe(1);
  });

  it("draws each named line as it says: one side, one width", () => {
    const expected: Record<string, string[]> = {
      "field-indicator": ["border-width: 1px"],
      "control-edge": ["border-width: 1px"],
      "focus-outline": ["outline-width: 2px"],
      "swatch-ring": ["outline-width: 2px"],
      "follow-halo": ["outline-width: 3px"],
      "follow-ring": ["outline-width: 2px"],
      "agent-halo": ["outline-width: 3px"],
      "table-rule": ["border-bottom-width: 1px"],
      "rail-line": ["width: 2px"],
      "button-outline": ["border-width: 1px"],
    };
    const css = designSystem.candidatesToCss(Object.keys(expected));
    Object.entries(expected).forEach(([name, drawn], at) => {
      const lines = declarations(css[at] ?? "")
        .map(([property, value]) =>
          lineOf(property, value) ? `${property}: ${value.trim()}` : null,
        )
        .filter(Boolean);
      expect(`${name}: ${lines.join(", ")}`).toBe(`${name}: ${drawn.join(", ")}`);
    });
  });

  it("finds no other line in the web app", async () => {
    expect(SOURCES.length).toBeGreaterThan(0);
    const refused: string[] = [];
    for (const path of SOURCES)
      refused.push(...refusedIn(path.replace("apps/web/src/", ""), await read(path)));
    expect(refused.join("\n")).toBe("");
  });

  it("draws every field from one look, and no field element outside the kit", async () => {
    const offenders: string[] = [];
    for (const path of SOURCES) {
      const text = withoutComments(await read(path), path);
      const relative = path.replace("apps/web/src/", "");
      // The code's slots draw their look over one bare field (`CODE_SLOT`).
      if (
        ![
          "components/ui/input.tsx",
          "components/ui/textarea.tsx",
          "components/ui/code-slots.tsx",
        ].includes(relative)
      )
        for (const hit of text.matchAll(/<(input|textarea|select)\b/g))
          offenders.push(`  ${relative}: <${hit[1]}>`);
    }
    for (const file of ["input.tsx", "textarea.tsx", "select.tsx"]) {
      const text = await read(`apps/web/src/components/ui/${file}`);
      if (!/FIELD_SURFACE/.test(text))
        offenders.push(`  components/ui/${file} does not read FIELD_SURFACE`);
    }
    if (!/CODE_SLOT/.test(await read("apps/web/src/components/ui/code-slots.tsx")))
      offenders.push("  components/ui/code-slots.tsx does not read CODE_SLOT");
    expect(offenders.join("\n")).toBe("");
  });
});
