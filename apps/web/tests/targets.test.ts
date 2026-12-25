import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { filesIn, read } from "@app/testing/files";
import { buttonVariants } from "@/components/ui/button";
import { PRESETS } from "@/lib/theme-preset";

/**
 * A control drawn smaller than it must be hit by is hit through `touch-target`
 * (`src/app/globals.css`): an invisible `::after` centred on it, 24px at least
 * (WCAG 2.5.8) and a touch target's 44px without a mouse, its drawing unchanged.
 * The `Button` primitive's small sizes take it themselves. The `::after` is
 * placed on the control, which must be positioned.
 *
 * Its limit: it judges a control's size written in its own tag — `size-<n>`,
 * or `h-<n>` with `w-<n>` — under 24px; a control sized by its content is
 * left to review.
 */

const src = join(import.meta.dir, "..", "src");
const sources = await Promise.all(
  (await filesIn("apps/web/src/**/*.tsx")).map(async (path) => ({
    file: path.slice("apps/web/src/".length),
    text: await read(path),
  })),
);

/** The opening tags of the controls a pointer hits; an arrow's `=>` inside one is not its end. */
function controlTags(text: string): string[] {
  return [...text.matchAll(/<(?:button|a|Link)\b(?:[^>]|=>)*>/g)].map((hit) => hit[0]);
}

/** Every class written in a string literal of a tag. */
function classesOf(tag: string): string[] {
  return [...tag.matchAll(/"([^"]*)"/g)].flatMap((hit) => (hit[1] ?? "").split(/\s+/));
}

/** Whether a tag draws a control under 24px on a side, with no hit area. */
function tooSmall(tag: string): boolean {
  const classes = classesOf(tag);
  if (classes.includes("touch-target") || classes.includes("sr-only")) return false;
  // Tailwind's spacing step `<n>` is `n × 4px`.
  const px = (prefix: string) =>
    classes.flatMap((name) => {
      const step = new RegExp(`^${prefix}-(\\d+(?:\\.\\d+)?)$`).exec(name)?.[1];
      return step === undefined ? [] : [Number(step) * 4];
    });
  const [size, height, width] = [px("size"), px("h"), px("w")];
  return (
    size.some((side) => side < 24) ||
    (height.length > 0 && width.length > 0 && [...height, ...width].some((side) => side < 24))
  );
}

describe("a small control", () => {
  it("is hit through a hit area when the Button draws it small", () => {
    for (const size of ["xs", "sm", "icon-xs", "icon-sm"] as const) {
      const classes = buttonVariants({ size }).split(" ");
      expect(classes).toContain("touch-target");
      expect(classes).toContain("relative");
    }
  });

  it("is never drawn under 24px in its own tag without one", () => {
    // The control: a scan blind to the shapes it must catch passes everything.
    const sample = `
      <button type="button" className="flex size-4 items-center" />
      <Link href="/" className="h-5 w-5 rounded-sm">
      <button className="relative flex size-4 touch-target" />
      <button onClick={() => go()} className="flex h-4 items-center px-2" />
      <a className="size-6">`;
    expect(controlTags(sample).filter(tooSmall)).toHaveLength(2);

    const offenders = sources.flatMap(({ file, text }) =>
      controlTags(text)
        .filter(tooSmall)
        .map((tag) => `  ${file}: ${tag.split("\n")[0]}`),
    );
    expect(offenders.join("\n")).toBe("");
  });
});

describe("a control's size follows the pointer", () => {
  /**
   * `--size-input`, the height of every button, field and select, is 44px for
   * a finger and 32px under a mouse (`@media (pointer: fine)`), and the
   * `touch-target` hit area grows to 44px on the same question: a control
   * drawn at the mouse's size on a touch screen would be hit at 32px, and a
   * small one at 24px on a tablet wider than `md`.
   */
  const css = readFileSync(join(src, "app", "globals.css"), "utf8");
  const FINE = "@media (pointer: fine)";
  const NOT_FINE = "@media not all and (pointer: fine)";
  const rem = (value: string | undefined) => Number(/([\d.]+)rem/.exec(value ?? "")?.[1]) * 16;
  const declared = (name: string, text: string) =>
    [...text.matchAll(new RegExp(`--${name}:\\s*([^;]+);`, "g"))].map((hit) => hit[1]);

  it("is 44px for a finger and the preset's density under a mouse", () => {
    // Under a mouse each preset sets its density (`--size-input-fine`): the default's 36px, and never
    // under the 24px a pointer may aim at (WCAG 2.5.8), for any preset.
    const fine = css.slice(css.indexOf(FINE));
    expect(css.includes(FINE)).toBe(true);
    expect(rem(declared("size-input", css)[0])).toBe(44);
    expect(declared("size-input", fine)[0]).toBe("var(--size-input-fine)");
    expect(declared("size-input-sm", fine)[0]).toBe("var(--size-input-sm-fine)");
    expect(rem(declared("size-input-fine", css)[0])).toBe(36);
    expect(rem(declared("size-input-sm-fine", css)[0])).toBe(32);
    const sizes = [...declared("size-input-fine", css), ...declared("size-input-sm-fine", css)];
    expect(sizes.length > 2).toBe(true);
    expect(sizes.filter((value) => rem(value) < 24)).toEqual([]);
    expect(rem(declared("size-target", css)[0])).toBe(44);
  });

  it("gives a table's row the preset's density under a mouse, and room for a finger otherwise", () => {
    const fine = css.slice(css.indexOf(FINE));
    expect(declared("size-row", fine)[0]).toBe("var(--size-row-fine)");
    expect(rem(declared("size-row", css)[0])).toBeGreaterThanOrEqual(48);
    expect(rem(declared("size-row-fine", css)[0])).toBe(48);
    // Each preset chooses its rows, never under a control and its padding.
    const rows = declared("size-row-fine", css);
    expect(rows.length).toBe(PRESETS.length);
    expect(rows.filter((value) => rem(value) < 40)).toEqual([]);
  });

  it("gives a small control a finger's hit area on the same question", () => {
    const utility = css.slice(
      css.indexOf("@utility touch-target"),
      css.indexOf("/*", css.indexOf("@utility touch-target")),
    );
    expect(utility.includes(NOT_FINE)).toBe(true);
    expect(utility.includes("max-md")).toBe(false);
  });
});

describe("a calendar fits a phone of 320px", () => {
  /**
   * Seven days of `--size-input-sm`, 44px on touch, and the grid's padding
   * are 332px, past a 320px viewport (WCAG 1.4.10): a day is capped at a
   * seventh of the viewport less 2rem, which the grid's `p-3` fits in.
   */
  it("caps a day at a seventh of the viewport less the grid's padding", () => {
    const calendar = readFileSync(join(src, "components", "ui", "calendar.tsx"), "utf8");
    const css = readFileSync(join(src, "app", "globals.css"), "utf8");
    const cells = css.slice(css.indexOf("@utility calendar-cells"));
    expect(
      cells.includes("--cell-size: min(var(--size-input-sm), calc((100vw - 2rem) / 7));"),
    ).toBe(true);
    expect(calendar.includes("group/calendar calendar-cells bg-background p-3 ")).toBe(true);
    // At 320px: seven days and 24px of padding hold in the viewport, and a day is past 24px.
    const day = Math.min(44, (320 - 32) / 7);
    expect(7 * day + 24).toBeLessThanOrEqual(320);
    expect(day).toBeGreaterThanOrEqual(24);
  });
});

describe("a dense control is a finger's size on touch", () => {
  /**
   * A primitive drawn at 28–36px under a mouse — a small select, the command
   * palette's field, a sidebar's link, a calendar's day — is a finger's
   * 44px on touch: its height is `--size-input-sm`, or its class string
   * carries `touch-target`, as the `Button`'s small sizes do. What keeps a
   * fixed size is named here with its reason, and the exemption fails once
   * the file no longer holds it.
   */
  const FIXED = /(?:^|:)(?:h|size)-(?:7|8|9)!?$|--spacing\((?:7|8|9)\)/;
  const EXCEPTIONS: Record<string, string> = {
    "avatar.tsx: size-8": "a picture, not a control",
    "sidebar.tsx: h-7":
      "the group's label, text and no control; the small and the sub-menu link sizes, which no screen uses",
  };

  it("takes --size-input-sm or a hit area, but for the named exceptions", () => {
    // The control: a scan blind to the shapes it must catch passes everything.
    expect(
      [
        "h-8",
        "data-[size=sm]:h-8",
        "size-8!",
        "[--cell-size:--spacing(8)]",
        "h-10",
        "h-(--size-input-sm)",
      ].filter((name) => FIXED.test(name)),
    ).toEqual(["h-8", "data-[size=sm]:h-8", "size-8!", "[--cell-size:--spacing(8)]"]);

    const found = new Set<string>();
    for (const { file: path, text } of sources.filter(({ file }) =>
      /^components\/ui\/[^/]+\.tsx$/.test(file),
    )) {
      const file = path.slice("components/ui/".length);
      for (const [, literal = ""] of text.matchAll(/"([^"\n]*)"/g)) {
        const classes = literal.split(/\s+/);
        if (classes.includes("touch-target")) continue;
        for (const name of classes) if (FIXED.test(name)) found.add(`${file}: ${name}`);
      }
    }
    expect([...found].filter((hit) => !(hit in EXCEPTIONS))).toEqual([]);
    expect(Object.keys(EXCEPTIONS).filter((hit) => !found.has(hit))).toEqual([]);
    const css = readFileSync(join(src, "app", "globals.css"), "utf8");
    const fine = css.slice(css.indexOf("@media (pointer: fine)"));
    expect(/--size-input-sm:\s*2\.75rem;/.test(css)).toBe(true);
    expect(/--size-input-sm:\s*var\(--size-input-sm-fine\);/.test(fine)).toBe(true);
  });
});

describe("a focused control is never hidden under the sticky header", () => {
  /**
   * The app shell's header sticks to the top (`h-(--size-header)`): a field
   * focused by Tab or by a form's refused submit would scroll under it
   * (WCAG 2.4.11, failure F110). The document's `scroll-padding-top` is the
   * header's height, read from the same token (technique C43).
   */
  it("keeps the header's height clear when the page scrolls to a focused element", () => {
    const css = readFileSync(join(src, "app", "globals.css"), "utf8");
    expect(/html\s*\{[^}]*scroll-padding-top:\s*var\(--sticky-under-header\)/.test(css)).toBe(true);
    expect(
      /--sticky-under-header:\s*calc\(var\(--size-header\) \+ var\(--page-banner-height, 0px\)\)/.test(
        css,
      ),
    ).toBe(true);
    const header = readFileSync(
      join(src, "app", "[locale]", "(app)", "_components", "app-header.tsx"),
      "utf8",
    );
    expect(header.includes("sticky") && header.includes("h-(--size-header)")).toBe(true);
  });

  it("keeps a sticky table header's height clear too", () => {
    // A row focused under a `DataTable`'s header, which sticks below the app's,
    // was hidden by it: the padding grows by its height on a page holding one.
    const css = readFileSync(join(src, "app", "globals.css"), "utf8");
    expect(
      /html:has\(\[data-sticky-header\]\)\s*\{[^}]*scroll-padding-top:\s*calc\(var\(--sticky-under-header\) \+ var\(--size-table-header\)\)/.test(
        css,
      ),
    ).toBe(true);
    const table = readFileSync(
      join(src, "components", "data-table", "data-table-frame.tsx"),
      "utf8",
    );
    expect(
      table.includes("data-sticky-header") &&
        table.includes("top-(--sticky-under-header)") &&
        table.includes("[&_th]:h-(--size-table-header)"),
    ).toBe(true);
  });

  it("keeps the page's banner in view by sticking, not by scrolling the focus away", () => {
    // Scrolled to, the banner at the top of a long page took the control acted
    // from, at its foot, out of view; sticking, it measures its height for
    // what sticks under it and for the scroll padding.
    const banner = readFileSync(join(src, "components", "page-banner.tsx"), "utf8");
    expect(banner.includes("scrollIntoView")).toBe(false);
    expect(banner.includes("sticky top-0") && banner.includes("--page-banner-height")).toBe(true);
    const shell = readFileSync(join(src, "app", "[locale]", "(app)", "layout.tsx"), "utf8");
    expect(shell.includes('<PageBanner className="top-(--size-header)" />')).toBe(true);
  });

  it("lets the table's header stick in a card, painted in the card's surface", () => {
    // A container that clips (`overflow-hidden`) is the scroll container a
    // sticky element sticks in: inside a card that never scrolls, the header
    // never stuck, and drew the page's colour, a band on the dark card.
    const card = readFileSync(join(src, "components", "ui", "card.tsx"), "utf8");
    expect(card.match(/\boverflow-(?:hidden|auto|scroll|clip)\b/g)).toBeNull();
    const table = readFileSync(
      join(src, "components", "data-table", "data-table-frame.tsx"),
      "utf8",
    );
    expect(table.includes("group-data-[slot=card]/card:bg-card")).toBe(true);
  });
});
