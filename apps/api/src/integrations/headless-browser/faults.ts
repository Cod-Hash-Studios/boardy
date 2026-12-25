import { DRAWN_FAULTS, type DrawnFault } from "@app/types/modules/boards/enums";
import { SCREEN_LIMITS } from "@app/types/modules/screens/limits";
import type { Page } from "playwright-core";

/** What does not hold in a page as the browser lays it out, which its file does not say. */
export interface Fault {
  kind: DrawnFault;
  /** The first few at fault, by their words. */
  named: string[];
  count: number;
}

const WORDS = 48;

/**
 * Read in the page once drawn, by its boxes alone. What a designer does on purpose is no fault: a
 * text ended by « … » or kept to a number of lines, one hidden for the eye alone, a large faint word
 * behind another. A page whose frame shows more than it can be read in time is read in part.
 */
const FAULTS = `(() => {
  const LINES = 600;
  const styles = new Map();
  const styleOf = (el) => styles.get(el) ?? (styles.set(el, getComputedStyle(el)), styles.get(el));
  const seen = (el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const plain = (text) => (text ?? "").replace(/\\s+/g, " ").trim();
  const nameOf = (el) =>
    plain(el.getAttribute("aria-label")) || plain(el.innerText ?? el.textContent) || plain(el.getAttribute("title")) ||
    plain(el.querySelector("img[alt]")?.getAttribute("alt")) || plain(el.getAttribute("placeholder")) ||
    "<" + el.tagName.toLowerCase() + ">";
  const alpha = (color) => {
    if (color === "transparent") return 0;
    const at = /^rgba\\(.*,\\s*([\\d.]+)\\)$/.exec(color) ?? /\\/\\s*([\\d.]+)\\)$/.exec(color);
    return at ? Number(at[1]) : 1;
  };
  const painted = (el) => {
    const style = styleOf(el);
    return alpha(style.backgroundColor) > 0.5 || style.backgroundImage !== "none" ||
      /^(IMG|VIDEO|CANVAS|svg)$/.test(el.tagName);
  };
  const boxed = (el) => painted(el) || parseFloat(styleOf(el).borderTopWidth) > 0;
  const clear = (el) => {
    let kept = alpha(styleOf(el).color);
    for (let at = el; at; at = at.parentElement) kept *= Number(styleOf(at).opacity);
    return kept < 0.35;
  };

  const lines = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node && lines.length < LINES; node = walk.nextNode()) {
    const el = node.parentElement;
    if (!el || !plain(node.data) || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TITLE)$/.test(el.tagName) || !seen(el)) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const box of range.getClientRects())
      if (box.width > 1 && box.height > 1) lines.push({ el, box, words: plain(node.data) });
  }

  // What makes the page scroll sideways: the first past its frame, each inside a block that is not. A
  // page that keeps itself from scrolling so has let it out on purpose.
  const root = document.documentElement;
  const wide = new Set();
  const sideways = (el) => /^(visible|auto|scroll)$/.test(styleOf(el).overflowX);
  if (root.scrollWidth > root.clientWidth + 1 && sideways(root) && sideways(document.body)) {
    const past = (box) => box.right > root.clientWidth + 1;
    const loose = (el) => {
      for (let at = el.parentElement; at && at !== document.body; at = at.parentElement)
        if (styleOf(at).overflowX !== "visible") return false;
      return true;
    };
    for (const el of document.body.querySelectorAll("*")) {
      if (wide.size === LINES) break;
      if (!past(el.getBoundingClientRect()) || !seen(el) || !loose(el)) continue;
      if (el.parentElement === document.body || !past(el.parentElement.getBoundingClientRect())) wide.add(el);
    }
    for (const { el, box } of lines)
      if (past(box) && !past(el.getBoundingClientRect()) && loose(el)) wide.add(el);
    if (wide.size === 0) wide.add(document.body);
  }

  // A text against the block that holds it, and against the button or the link it stands in.
  const PRESSED = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [onclick]';
  const held = new Map();
  const holds = (el, box) => held.has(el) ? held.get(el).push(box) : held.set(el, [box]);
  for (const { el, box } of lines) {
    let block = el;
    while (block.parentElement && /^(inline|contents)$/.test(styleOf(block).display)) block = block.parentElement;
    holds(block, box);
    const control = el.closest(PRESSED);
    if (control && control !== block && styleOf(control).display !== "inline") holds(control, box);
  }
  const unfit = [];
  for (const [el, boxes] of held) {
    const style = styleOf(el);
    const frame = el.getBoundingClientRect();
    // One hidden for the eye alone, turned, or cut on purpose.
    if (frame.width <= 2 || frame.height <= 2 || style.transform !== "none" || style.clipPath !== "none") continue;
    if (style.webkitLineClamp !== "none") continue;
    const keeps = (over) => over === "hidden" || over === "clip" || (over === "visible" && boxed(el));
    const across = keeps(style.overflowX) && style.textOverflow !== "ellipsis";
    const down = keeps(style.overflowY);
    const inside = (box) =>
      box.right > frame.left && box.left < frame.right && box.bottom > frame.top && box.top < frame.bottom;
    const beyond = (box) =>
      (across && (box.right > frame.right + 2 || box.left < frame.left - 2)) ||
      (down && (box.bottom > frame.bottom + box.height * 0.4 || box.top < frame.top - box.height * 0.4));
    if (boxes.some(inside) && boxes.some(beyond)) unfit.push(el);
  }

  const overlaps = new Set();
  for (let a = 0; a < lines.length; a++) {
    for (let b = a + 1; b < lines.length; b++) {
      const [one, two] = [lines[a], lines[b]];
      if (overlaps.has(one.el) && overlaps.has(two.el)) continue;
      const width = Math.min(one.box.right, two.box.right) - Math.max(one.box.left, two.box.left);
      const height = Math.min(one.box.bottom, two.box.bottom) - Math.max(one.box.top, two.box.top);
      const [small, large] = one.box.height < two.box.height ? [one, two] : [two, one];
      if (width < 6 || height < small.box.height * 0.5) continue;
      if (one.el === two.el || one.el.contains(two.el) || two.el.contains(one.el)) continue;
      if (one.words === two.words || large.box.height > small.box.height * 4 || clear(one.el) || clear(two.el)) continue;
      const x = Math.max(one.box.left, two.box.left) + width / 2;
      const y = Math.max(one.box.top, two.box.top) + height / 2;
      const under = document.elementsFromPoint(x, y);
      const at = [one.el, two.el].map((el) => under.indexOf(el));
      if (at.includes(-1)) continue;
      if (under.slice(0, Math.max(...at)).some(painted)) continue;
      overlaps.add(one.el).add(two.el);
    }
  }

  // One the keyboard passes over is the pointer's other way to a target it reaches; one out of the
  // page's top or left, or cut to nothing, waits there for the keyboard.
  const targets = [...document.querySelectorAll(PRESSED)].slice(0, LINES)
    .filter((el) => seen(el) && !el.disabled && el.tabIndex >= 0 && !el.parentElement?.closest(PRESSED))
    .map((el) => ({ el, box: el.getBoundingClientRect() }))
    .filter(({ el, box }) => box.width > 1 && box.height > 1 && box.right > 0 && box.bottom > 0 &&
      styleOf(el).clipPath === "none");
  const under = ({ box }) => box.width < 24 || box.height < 24;
  const said = (el) => styleOf(el).display === "inline" &&
    [...el.parentElement.childNodes].some((node) => node.nodeType === 3 && plain(node.data).length > 1);
  const near = (one, two) => {
    const [x, y] = [one.box.left + one.box.width / 2, one.box.top + one.box.height / 2];
    const [u, v] = [two.box.left + two.box.width / 2, two.box.top + two.box.height / 2];
    if (under(two) && Math.hypot(x - u, y - v) < 24) return true;
    const across = Math.max(two.box.left - x, 0, x - two.box.right);
    const down = Math.max(two.box.top - y, 0, y - two.box.bottom);
    return Math.hypot(across, down) < 12;
  };
  const small = targets.filter((one) =>
    under(one) && !said(one.el) && targets.some((two) => two !== one && near(one, two)));

  const some = (els) => ({
    named: els.slice(0, ${SCREEN_LIMITS.faultsNamed}).map((el) => nameOf(el).slice(0, ${2 * WORDS})),
    count: els.length,
  });
  return {
    too_wide: some([...wide]),
    text_unfit: some(unfit),
    texts_overlap: some([...overlaps]),
    small_target: some(small.map(({ el }) => el)),
  };
})()`;

/** One kind of what the page answered, held to its shape: its own scripts can answer anything. */
function faultOf(kind: DrawnFault, value: unknown): Fault[] {
  const { named, count } = (value ?? {}) as { named?: unknown; count?: unknown };
  if (!Array.isArray(named) || !Number.isSafeInteger(count)) return [];
  const words = named
    .slice(0, SCREEN_LIMITS.faultsNamed)
    // By whole letters, each of one or two units, and without what Postgres refuses.
    .map((word) =>
      String(word)
        .replace(/\p{Surrogate}/gu, "\uFFFD")
        .replaceAll("\0", " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .map((word) => [...word].slice(0, WORDS).join(""))
    .filter(Boolean);
  return words.length > 0
    ? [{ kind, named: words, count: Math.max(words.length, count as number) }]
    : [];
}

/** A page's faults as it stands in its viewport; none for one whose own scripts keep it from being read. */
export async function faultsOf(page: Page): Promise<Fault[]> {
  const read = (await page.evaluate(FAULTS).catch(() => null)) as Record<string, unknown> | null;
  return DRAWN_FAULTS.flatMap((kind) => faultOf(kind, read?.[kind]));
}
