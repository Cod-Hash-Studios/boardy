import type { ScreenCommand, ScreenLink, ScreenMessage } from "@app/types/modules/screens/channel";

type Said<M> = M extends unknown ? Omit<M, "v"> : never;
type Wheeled = Extract<Said<ScreenMessage>, { type: "wheel" }>;
type Placed = Pick<
  MouseEvent,
  "clientX" | "clientY" | "shiftKey" | "ctrlKey" | "metaKey" | "altKey"
>;
type Rolled = Placed & Pick<WheelEvent, "deltaX" | "deltaY" | "deltaMode">;
/** Any letter: the board's list says which pick a tool, and drops the others. */
type ToolLetter = Extract<ScreenMessage, { type: "key" }>["key"];
/** Any word of a link's: the board's lists say which it knows, and drop the others. */
type LinkWords = Pick<ScreenLink, "transition" | "over" | "when">;
type Moved = Extract<Said<ScreenMessage>, { type: "move" }>;
type Outlined = Extract<Said<ScreenMessage>, { type: "outlined" }>;
type Box = NonNullable<Extract<ScreenMessage, { type: "spaced" }>["box"]>;
type Edit = Extract<ScreenMessage, { type: "edits" }>["edits"][number];
type Preview = Extract<ScreenCommand, { type: "preview" }>;
type Update = Extract<ScreenCommand, { type: "update" }>;
type Told = Extract<ScreenCommand, { type: "state" }>;

/**
 * Runs in every screen served (`html.ts` says what it does for the board), which carries this
 * function's own source: it reads nothing outside itself but types, and trusts nothing the page may
 * have changed. It speaks to the board through the port the board gives its document (decision 0032).
 */
export function pageScript(): void {
  /** An element of the file: it has its place in it, and a style. */
  type Shown = HTMLElement | SVGElement;
  /** Words typed in an element, what they were in the file, and where a file written since has it. */
  type Words = { el: Shown; was: string; place: { at: number; sha256: string } | null };
  /** In the window's pixels, whatever the board's zoom: the hand is as steady at 25 % as at 100 %. */
  const SLOP = 4,
    /** How far the pointer goes, in the board's pixels, before a wheel begun elsewhere is over: Chrome's. */
    MOVED = 10,
    /** How far past an element's edge the pointer still means it, rather than what holds it. */
    REACH = 6,
    /** Under it, seen from afar, an element is no target: what holds it is. */
    SMALLEST = 8,
    /** A control no taller, in the page's own pixels, is one thing: its icon and its words with it. */
    CONTROL = 72,
    /** An element holding others over that share of the page is its ground: a press takes the screen. */
    GROUND = 0.6,
    /** How long the pointer rests on what holds an element before that is outlined in its place. */
    REST_MS = 120,
    /** How long a file written since is waited for: past it the board has laid the page again. */
    READ_MS = 10_000,
    /** How many elements the board hears of at once (`CHANNEL_LIMITS.chosen`). */
    CHOSEN = 50,
    /** And how many gaps between what one holds (`CHANNEL_LIMITS.spaces`, its four sides apart). */
    GAPS = 20,
    /** How long after its load a page may still grow to where the one before it was scrolled. */
    GROW_MS = 1000,
    /** What the prototype's screens share, all its keys and values (`CHANNEL_LIMITS.state`), and its keys. */
    SHARED = 3500,
    SHARED_KEYS = 32,
    /** How long what the page changes of it waits, to be told at once. */
    SHARE_MS = 16,
    /**
     * How long a press waits for the board's word, sent before it: a page busy 200 ms a frame heard it
     * 600 ms after the press.
     */
    AHEAD_MS = 2000,
    /**
     * From a page's first frame painted to its largest picture there, which a browser decodes apart:
     * one of 36 megapixels left a hole 5 times in 12 without it, and none in 10 with it.
     */
    DECODED_MS = 150;
  let g = false,
    ed = false,
    u = false,
    /** A board spoke to it as one it laid, which neither the player nor the page seen alone does. */
    onBoard = false,
    press: { x: number; y: number; sent: boolean; ev: PointerEvent } | null = null,
    /** A press, and its release, come before the board's word that the page has the pointer. */
    ahead: { down: PointerEvent; up: PointerEvent | null; at: number } | null = null,
    /** Where the pointer was handed to the page, until it moved from there. */
    from: { x: number; y: number } | null = null,
    drag: { x: number; y: number; l: number; t: number } | null = null,
    sel: Shown | null = null,
    /** Those the board's panel selected with it. */
    also: Shown[] = [],
    /** The elements dressed with values not written, their style before and as it was laid. */
    previewed: { el: Shown; was: string | null; laid: string | null; names: string[] }[] = [],
    editing: Shown | null = null,
    before = "",
    /** Where the element typed in stands in a file written since, which this page does not show. */
    rebased: Words["place"] = null,
    /** The changes sent and not answered yet, in their order: words, or another (`null`). */
    sent: { words: Words | null; sha256: string; moves: boolean }[] = [],
    /** One of its changes moved the places of the elements after it: a file written since has others. */
    displaced = false,
    /** Those of them refused, until the file written meanwhile is read. */
    owed: typeof sent = [],
    /** The board's last `update`, and the one to answer once no word is held any more. */
    asked = -1,
    leaving = -1,
    /** A file this page shows already, whose writing the board has not told yet. */
    early = "",
    lastClick: { t: number; x: number; y: number; el: Shown | null } | null = null,
    hovEl: Shown | null = null,
    /** The board's zoom: how many of the window's pixels one of the page's takes. */
    scale = 1,
    /** The pointer is on a player or a part marked live, which takes it itself. */
    onLive = false,
    /** What the pointer aims at, outlined (`hovEl`) at once or after a rest. */
    aimed: Shown | null = null,
    waiting: ReturnType<typeof setTimeout> | undefined,
    following = false,
    /** What is outlined as the board was last told it, and whether that was in this frame. */
    outlined = "",
    drawn = false,
    /** The spaces of the element selected as the board was last told them. */
    spaced = "",
    port: MessagePort | null = null,
    /** What was to be said with no port yet: said once the board gave one. */
    unsaid: Said<ScreenMessage> | null = null,
    /** How many times it said it is ready with no port come for it yet. */
    readies = 0,
    /** A move and a wheel already told in this frame: the next ones wait for the next, added up. */
    told = false,
    moved: Moved | null = null,
    wheeled: Wheeled | null = null;
  const framed = parent !== window;
  // Over the page while it is edited: the page sees no pointer, so nothing in it moves, opens or
  // changes the pointer's look as one aims, and what is under it is read from the page itself.
  const veil = document.createElement("div");
  veil.setAttribute("data-boardy", "veil");
  veil.style.cssText =
    "position:fixed;inset:0;z-index:2147483646;display:none;user-select:none;-webkit-user-select:none";
  function cover() {
    const on = g && ed && !editing && !onLive;
    if (on && !veil.isConnected) document.documentElement.append(veil);
    veil.style.display = on ? "block" : "none";
  }
  /** The part of an element one sees, cut by what crops or scrolls it and by the window. */
  function visible(el: Element | null): Outlined["hover"] {
    if (!el?.isConnected) return null;
    const r = el.getBoundingClientRect();
    let left = Math.max(r.left, 0),
      top = Math.max(r.top, 0),
      right = Math.min(r.right, innerWidth),
      bottom = Math.min(r.bottom, innerHeight),
      placed = getComputedStyle(el).position;
    for (let p = el.parentElement; p && placed !== "fixed"; p = p.parentElement) {
      // What these two crop, the window does.
      if (p === document.body || p === document.documentElement) break;
      const cs = getComputedStyle(p);
      // Placed absolutely, it is cropped by what it is placed in, not by what merely holds it.
      if (placed === "absolute" && cs.position === "static" && cs.transform === "none") continue;
      placed = cs.position;
      const crop = p.getBoundingClientRect();
      if (cs.overflowX !== "visible") {
        left = Math.max(left, crop.left);
        right = Math.min(right, crop.right);
      }
      if (cs.overflowY !== "visible") {
        top = Math.max(top, crop.top);
        bottom = Math.min(bottom, crop.bottom);
      }
    }
    if (right < left || bottom < top) return null;
    return { x: near(left), y: near(top), w: near(right - left), h: near(bottom - top) };
  }
  function elementOf(target: EventTarget | null): Element | null {
    return target instanceof Element ? target : null;
  }
  function marked(t: Element | null): Shown | null {
    const m = t?.closest<Shown>("[data-cb-at]") ?? null;
    return m === document.documentElement || m === document.body ? null : m;
  }
  function up1(el: Element | null): Shown | null {
    return marked(el?.parentElement ?? null);
  }
  function under(x: number, y: number): Element | null {
    return document.elementsFromPoint(x, y).find((el) => !el.hasAttribute("data-boardy")) ?? null;
  }
  /** An element as one sees it: a drawing whole, a word with the text it stands in. */
  function seen(t: Element | null): Shown | null {
    let top = t;
    for (let svg = t?.closest("svg"); svg; svg = svg.parentElement?.closest("svg")) top = svg;
    let el = marked(top);
    for (
      let p = up1(el);
      el && p && writes(el) && getComputedStyle(el).display === "inline";
      p = up1(el)
    ) {
      if (![...p.childNodes].some((n) => n instanceof Text && n.data.trim() !== "")) break;
      el = p;
    }
    return el;
  }
  /** The control an element is a piece of, or itself. */
  function whole(el: Shown | null): Shown | null {
    const control = marked(el?.closest("button,a[href],[role=button]") ?? null);
    return control && control.getBoundingClientRect().height <= CONTROL ? control : el;
  }
  function isGround(el: Element): boolean {
    const r = el.getBoundingClientRect(),
      w = Math.min(r.right, innerWidth) - Math.max(r.left, 0),
      h = Math.min(r.bottom, innerHeight) - Math.max(r.top, 0);
    return (
      w > 0 &&
      h > 0 &&
      w * h >= GROUND * innerWidth * innerHeight &&
      el.querySelector("[data-cb-at]") !== null
    );
  }
  function tiny(el: Element): boolean {
    const r = el.getBoundingClientRect();
    return Math.min(r.width, r.height) * scale < SMALLEST;
  }
  /** What a press at this point selects, which is what the pointer there outlines. */
  function aim(x: number, y: number): Shown | null {
    let el = whole(seen(under(x, y)));
    if (scale < 1) for (let p = up1(el); el && p && tiny(el) && !isGround(p); p = up1(el)) el = p;
    if (el && isGround(el)) el = null;
    // What is outlined or selected already is kept to its edge and a little past, over what holds it.
    const reach = REACH / scale;
    const kept = [hovEl, sel].find((one) => {
      if (!one?.isConnected || (el && !el.contains(one))) return false;
      const r = one.getBoundingClientRect();
      return (
        x >= r.left - reach && x <= r.right + reach && y >= r.top - reach && y <= r.bottom + reach
      );
    });
    return kept ?? el;
  }
  function hover(el: Shown | null) {
    if (el === aimed) return;
    clearTimeout(waiting);
    // From an element to what holds it, the pointer may only be on its way to the next one.
    const crossing = el !== null && aimed !== null && el.contains(aimed);
    aimed = el;
    outline(crossing ? null : el);
    if (crossing) waiting = setTimeout(outline, REST_MS, el);
  }
  function outline(el: Shown | null) {
    hovEl = el;
    draw();
  }
  /**
   * What is outlined, told to the board, which draws it: at once, then each frame while it stands,
   * since it moves with the page's own animations; once a frame at most, and only what changed.
   */
  function draw() {
    if (!drawn) tellOutline();
    if (following) return;
    following = true;
    requestAnimationFrame(function step() {
      drawn = false;
      tellOutline();
      following = drawn || sel !== null || hovEl !== null;
      if (following) requestAnimationFrame(step);
    });
  }
  /** Two decimals say where a thing is. */
  function near(v: number) {
    return Math.round(v * 100) / 100;
  }
  /** What a computed length is worth in pixels, `null` for one that says no such thing. */
  function px(value: string): number | null {
    return value === "normal" ? 0 : /^[\d.]+px$/.test(value) ? parseFloat(value) : null;
  }
  /** The corners of an element, when the four are one and round something. */
  function roundness(el: HTMLElement, cs: CSSStyleDeclaration, w: number, h: number) {
    const corner = cs.borderTopLeftRadius;
    const alike = [cs.borderTopRightRadius, cs.borderBottomRightRadius, cs.borderBottomLeftRadius];
    if (alike.some((one) => one !== corner)) return null;
    const share = /^([\d.]+)%$/.exec(corner)?.[1];
    const radius = share ? (Math.min(w, h) * Number(share)) / 100 : px(corner);
    const shows =
      radius !== 0 ||
      /^(IMG|VIDEO)$/.test(el.tagName) ||
      !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(cs.backgroundColor) ||
      cs.backgroundImage !== "none" ||
      cs.boxShadow !== "none" ||
      parseFloat(cs.borderTopWidth) > 0;
    return radius === null || !shows ? null : near(Math.min(radius, w / 2, h / 2));
  }
  /** The gaps an element sets between what it holds, two by two, each where it is all that parts them. */
  function gapsOf(el: HTMLElement, gap: Box["gap"]): Box["spaces"] {
    const rects = [...el.children].slice(0, 2 * GAPS).flatMap((one) => {
      const r = one.getBoundingClientRect();
      const away = /^(absolute|fixed)$/.test(getComputedStyle(one).position);
      return away || r.width === 0 || r.height === 0 ? [] : [r];
    });
    const found: Box["spaces"] = [];
    for (let i = 1; i < rects.length && found.length < GAPS; i++) {
      const [one, other] = [rects[i - 1], rects[i]] as [DOMRect, DOMRect];
      const [left, right] = one.left <= other.left ? [one, other] : [other, one];
      const [upper, lower] = one.top <= other.top ? [one, other] : [other, one];
      const x = Math.min(one.left, other.left),
        y = upper.top,
        w = right.left - left.right,
        h = lower.top - upper.bottom;
      if (Math.abs(w - gap.column) < 1 && h < 0)
        found.push({
          is: "column-gap",
          x: near(left.right),
          y: near(y),
          w: near(Math.max(0, w)),
          h: near(Math.max(one.bottom, other.bottom) - y),
        });
      else if (Math.abs(h - gap.row) < 1 && w < 0)
        found.push({
          is: "row-gap",
          x: near(x),
          y: near(upper.bottom),
          w: near(Math.max(one.right, other.right) - x),
          h: near(Math.max(0, h)),
        });
    }
    return found;
  }
  /** What the board's handles set of an element (BRD-67), `null` for one they would not. */
  function spacesOf(el: Element): Box | null {
    const sha256 = sha(),
      seen = visible(el);
    if (!sha256 || !seen || !(el instanceof HTMLElement)) return null;
    if (/^(CB|BOARDY)-/.test(el.tagName) || el.closest("[data-cb-locked]")) return null;
    const cs = getComputedStyle(el),
      r = el.getBoundingClientRect(),
      pictured = /^(IMG|VIDEO|CANVAS)$/.test(el.tagName);
    if (cs.display === "inline" && !pictured) return null;
    // Turned or scaled, a pixel of it is none of the board's.
    if (Math.abs(r.width - el.offsetWidth) >= 1 || Math.abs(r.height - el.offsetHeight) >= 1)
      return null;
    const lays = /flex|grid/.test(cs.display),
      gap = { row: near(px(cs.rowGap) ?? 0), column: near(px(cs.columnGap) ?? 0) },
      [top, right, bottom, left] = [
        cs.paddingTop,
        cs.paddingRight,
        cs.paddingBottom,
        cs.paddingLeft,
      ].map((one) => near(px(one) ?? 0)) as [number, number, number, number],
      x = near(r.left + parseFloat(cs.borderLeftWidth)),
      y = near(r.top + parseFloat(cs.borderTopWidth)),
      w = near(r.right - parseFloat(cs.borderRightWidth) - x),
      h = near(r.bottom - parseFloat(cs.borderBottomWidth) - y);
    const padded = !pictured && (lays || top + right + bottom + left > 0);
    return {
      sha256,
      at: at(el),
      frame: { x: near(r.left), y: near(r.top), w: near(r.width), h: near(r.height) },
      seen,
      over: aimed !== null && el.contains(aimed),
      spaces: [
        ...(padded
          ? ([
              { is: "padding-top", x, y, w, h: top },
              { is: "padding-right", x: near(x + w - right), y, w: right, h },
              { is: "padding-bottom", x, y: near(y + h - bottom), w, h: bottom },
              { is: "padding-left", x, y, w: left, h },
            ] as const)
          : []),
        ...(lays && px(cs.rowGap) !== null && px(cs.columnGap) !== null ? gapsOf(el, gap) : []),
      ],
      gap,
      radius: roundness(el, cs, r.width, r.height),
    };
  }
  function tellSpaces() {
    const now: Extract<Said<ScreenMessage>, { type: "spaced" }> = {
      type: "spaced",
      box: sel && !editing && also.length === 0 ? spacesOf(sel) : null,
    };
    const said = now.box ? JSON.stringify(now) : "";
    if (said === spaced) return;
    spaced = said;
    drawn = true;
    post(now);
  }
  function tellOutline() {
    if (!port) return;
    tellSpaces();
    const el = editing || sel,
      all = el ? [el, ...also].slice(0, CHOSEN) : [],
      frames = all.map(visible).filter((one) => one !== null),
      one = all.length === 1 ? el : null,
      r = one?.getBoundingClientRect();
    const now: Outlined = {
      type: "outlined",
      sha256: sha() || null,
      at: { hover: hovEl && at(hovEl), selected: all.map(at) },
      hover: hovEl && all.includes(hovEl) ? null : visible(hovEl),
      selected:
        frames.length > 0
          ? {
              frames,
              parent: visible(up1(one)),
              size: r && !editing ? { w: Math.round(r.width), h: Math.round(r.height) } : null,
            }
          : null,
    };
    const said = hovEl || el ? JSON.stringify(now) : "";
    if (said === outlined) return;
    outlined = said;
    drawn = true;
    post(now);
  }
  function at(el: Element): number {
    return Number(el.getAttribute("data-cb-at"));
  }
  function script() {
    return document.querySelector('script[data-boardy="links"]');
  }
  /** Shows the page in one of its states (`states.ts`), its base as `null`; `false`: it has none of that name. */
  function show(name: string | null): boolean {
    const [root, rule] = [
      document.documentElement,
      document.querySelector('style[data-boardy="when"]'),
    ];
    const state = name === "base" ? null : name;
    if (!rule || (state && !/^[a-z0-9][a-z0-9-]{0,39}$/.test(state))) return false;
    if (state && !document.querySelector(`[data-cb-when~="${state}"]`)) return false;
    if (state) root.setAttribute("data-cb-state", state);
    else root.removeAttribute("data-cb-state");
    rule.textContent = `[data-cb-when]:not([data-cb-when~="${state ?? "base"}"]){display:none!important}`;
    return true;
  }
  /** The same, asked by the page itself. */
  function showOwn(name: string | null): boolean {
    const known = show(name);
    if (known) post({ type: "shown", when: name === "base" ? null : name });
    return known;
  }
  function post(m: Said<ScreenMessage>) {
    if (port) port.postMessage({ ...m, v: 1 });
    else if (framed) {
      unsaid = m;
      ready();
    }
  }
  function ready() {
    if (!framed) return;
    readies++;
    parent.postMessage({ type: "boardy:ready" }, "*");
  }
  function sha(from: Document = document) {
    return from.querySelector('script[data-boardy="links"]')?.getAttribute("data-sha") ?? "";
  }
  function send(edits: Edit[], words: Words | null = null) {
    const sha256 = words?.place?.sha256 ?? sha();
    if (!sha256) return;
    const held = (html: string) =>
      new DOMParser().parseFromString(html, "text/html").querySelectorAll("*").length;
    const moves = edits.some(
      (one) =>
        one.kind === "remove" ||
        (one.kind === "html" && words !== null && held(one.html) !== held(words.was)),
    );
    sent.push({ words, sha256, moves });
    post({ type: "edits", sha256, edits });
  }
  function sendWords(words: Words) {
    const { el, was, place } = words;
    const one = place?.at ?? at(el);
    if (el.children.length === 0 && was.indexOf("<") === -1)
      send([{ kind: "text", at: one, text: el.textContent ?? "" }], words);
    else send([{ kind: "html", at: one, html: clean(el) }], words);
  }
  function where(e: Placed) {
    return {
      x: e.clientX,
      y: e.clientY,
      shift: e.shiftKey,
      ctrl: e.ctrlKey,
      meta: e.metaKey,
      alt: e.altKey,
    };
  }
  /** What waited for the next frame, told now. */
  function catchUp(): boolean {
    const [m, w] = [moved, wheeled];
    moved = null;
    wheeled = null;
    if (m) post(m);
    if (w) post(w);
    return m !== null || w !== null;
  }
  function tell(type: "press" | "release" | "menu", e: MouseEvent) {
    catchUp();
    post({ type, ...where(e) });
  }
  function eachFrame() {
    if (told) return;
    told = true;
    catchUp();
    requestAnimationFrame(() => {
      told = false;
      if (moved || wheeled) eachFrame();
    });
  }
  function tellMove(e: MouseEvent) {
    moved = { type: "move", ...where(e) };
    eachFrame();
  }
  function tellWheel(e: Rolled) {
    const mode = e.deltaMode === 1 ? 1 : e.deltaMode === 2 ? 2 : 0;
    const now: Wheeled = { type: "wheel", ...where(e), dx: e.deltaX, dy: e.deltaY, mode };
    const was = wheeled;
    if (was) {
      // A pinch is no scroll, nor a line a pixel: only wheels alike add up.
      if (was.mode === mode && was.ctrl === now.ctrl && was.meta === now.meta) {
        now.dx += was.dx;
        now.dy += was.dy;
      } else catchUp();
    }
    wheeled = now;
    eachFrame();
  }
  function choose([el, ...more]: Shown[]) {
    sel = el ?? null;
    also = more;
    cover();
    hover(null);
    draw();
  }
  function pick(el: Shown | null) {
    // Said first: the board draws the selection of the page it holds selected alone.
    if (el) {
      post({ type: "picked" });
      window.focus();
    }
    choose(el ? [el] : []);
  }
  /** The elements at these places of a file, if it is the one shown. */
  function placed(sha256: string, places: readonly number[]): Shown[] {
    if (sha() !== sha256) return [];
    return places
      .map((one) => marked(document.querySelector(`[data-cb-at="${one}"]`)))
      .filter((one) => one !== null);
  }
  /** Takes off what is previewed: what the page itself set in that style meanwhile stays. */
  function undress() {
    for (const { el, was, laid, names } of previewed.splice(0)) {
      if (el.getAttribute("style") === laid) {
        if (was === null) el.removeAttribute("style");
        else el.setAttribute("style", was);
        continue;
      }
      const before = document.createElement("i").style;
      before.cssText = was ?? "";
      for (const name of names)
        el.style.setProperty(name, before.getPropertyValue(name), before.getPropertyPriority(name));
    }
  }
  function preview({ sha256, at: places, values }: Preview) {
    undress();
    const names = Object.keys(values ?? {});
    for (const el of values ? placed(sha256, places) : []) {
      const was = el.getAttribute("style");
      for (const name of names) el.style.setProperty(name, values?.[name] ?? "");
      previewed.push({ el, was, laid: el.getAttribute("style"), names });
    }
    draw();
  }
  function clean(el: Shown): string {
    const c = el.cloneNode(true) as Shown;
    for (const one of c.querySelectorAll("[data-cb-at],[contenteditable]")) {
      one.removeAttribute("data-cb-at");
      one.removeAttribute("contenteditable");
    }
    return c.innerHTML;
  }
  function alive(t: EventTarget | null): boolean {
    return elementOf(t)?.closest("video,audio,[data-cb-live]") != null;
  }
  function writes(el: Element): boolean {
    return (
      (el.textContent ?? "").trim() !== "" &&
      !/^(IMG|INPUT|TEXTAREA|SELECT|VIDEO|AUDIO|CANVAS|SVG|IFRAME|BUTTON)$/i.test(el.tagName)
    );
  }
  function caret(el: Element, x: number, y: number) {
    let r: Range | null = null;
    if (document.caretRangeFromPoint) r = document.caretRangeFromPoint(x, y);
    else if (document.caretPositionFromPoint) {
      const p = document.caretPositionFromPoint(x, y);
      if (p) {
        r = document.createRange();
        r.setStart(p.offsetNode, p.offset);
      }
    }
    if (r && el.contains(r.startContainer)) {
      r.collapse(true);
      select(r);
    } else caretAtEnd(el);
  }
  function caretAtEnd(el: Element) {
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(false);
    select(r);
  }
  function select(r: Range) {
    const s = getSelection();
    s?.removeAllRanges();
    s?.addRange(r);
  }
  function edit(el: Shown, point: { x: number; y: number } | null) {
    undress();
    editing = el;
    before = clean(el);
    el.setAttribute("contenteditable", "true");
    el.focus();
    if (point) caret(el, point.x, point.y);
    else caretAtEnd(el);
    sel = el;
    also = [];
    cover();
    post({ type: "editing", on: true });
    hover(null);
    draw();
  }
  function done(): Shown | null {
    const el = editing;
    if (!el) return null;
    editing = null;
    el.removeAttribute("contenteditable");
    getSelection()?.removeAllRanges();
    if (clean(el) !== before) sendWords({ el, was: before, place: rebased });
    rebased = null;
    // After the words: the board takes them from the page it holds in edit alone.
    post({ type: "editing", on: false });
    leave();
    return el;
  }
  function answer(n: number, isDone: boolean) {
    leaving = -1;
    const side = (px: number) => Math.max(-1e6, Math.min(1e6, px));
    const scroll = { x: side(scrollX), y: side(scrollY) };
    post({ type: "updated", n, done: isDone, moved: displaced, scroll });
  }
  /**
   * Tells the board that the page has painted: all it loads is there, if it is to be `whole`, then
   * two frames, the first painted by the second. A browser gives none to a page out of the view, nor
   * in a tab behind another. One that `stayed` in the view has its pictures decoded.
   */
  function paint(n: number, whole: boolean, stayed = false) {
    onBoard = true;
    if (whole && document.readyState !== "complete")
      return addEventListener("load", () => paint(n, whole), { once: true });
    const said = () => post({ type: "painted", n });
    requestAnimationFrame(() =>
      requestAnimationFrame(() => (stayed ? said() : setTimeout(said, DECODED_MS))),
    );
  }
  /** Lets the board lay the page again, once every word typed here is in the file. */
  function leave() {
    if (leaving >= 0 && !editing && sent.length === 0) answer(leaving, false);
  }
  /**
   * Whether a document is what its file says and nothing more. A script may hold any element and
   * have changed any other: which, no one can tell, so a page that has one is laid again.
   */
  function plain(from: Document): boolean {
    for (const el of from.querySelectorAll("*")) {
      if (el.localName === "script" && el.getAttribute("data-boardy") !== "links") return false;
      if (el.shadowRoot || el.hasAttribute("shadowrootmode")) return false;
      for (const { name, value } of el.attributes)
        if (/^on/i.test(name) || /^\s*javascript:/i.test(value)) return false;
    }
    return true;
  }
  /** What a document cannot take in place without a blink: its sheets, its script of ours. */
  function loads(from: Document): string {
    const all = from.querySelectorAll('link,base,meta[http-equiv],script[data-boardy="links"]');
    const sheets = [...from.querySelectorAll("style")].map((one) => one.textContent ?? "");
    return JSON.stringify([
      from.querySelector('style[data-boardy="when"]') !== null,
      [...all].map((el) => (el.localName === "script" ? el.textContent : el.outerHTML)),
      sheets.flatMap((css) => css.match(/@import[^;]*/gi) ?? []),
    ]);
  }
  /** A node as its file writes it: its places left out, and words typed read as they were. */
  function written(node: Node, held: Words[]): string {
    if (!(node instanceof Element)) return `${node.nodeType}${node.nodeValue}`;
    const typed = held.find((one) => one.el === node);
    let from: Element = node;
    if (typed) {
      from = node.cloneNode(false) as Element;
      from.removeAttribute("contenteditable");
      from.innerHTML = typed.was;
    }
    return from.outerHTML.replace(/ data-cb-at="\d*"/g, "");
  }
  function kind(node: Node): string {
    return node instanceof Element ? `${node.nodeName}#${node.id}` : String(node.nodeType);
  }
  function theirs(parent: Element): Node[] {
    return [...parent.childNodes].filter(
      (one) => !(one instanceof Element && one.hasAttribute("data-boardy")),
    );
  }
  /**
   * The node of this page each node of the file's goes on with, by its index: those written alike,
   * in order and as many as can be, then between two of them those of one kind.
   */
  function pairs(a: Node[], b: Node[], held: Words[]): { on: number[]; alike: boolean[] } {
    const [x, y] = [a.map((one) => written(one, held)), b.map((one) => written(one, []))];
    const on: number[] = b.map(() => -1),
      alike = b.map(() => false);
    const match = (i: number, j: number) => {
      on[j] = i;
      alike[j] = x[i] === y[j];
    };
    let [start, endA, endB] = [0, a.length, b.length];
    while (start < endA && start < endB && x[start] === y[start]) match(start, start++);
    while (endA > start && endB > start && x[endA - 1] === y[endB - 1]) match(--endA, --endB);
    const [rows, cols] = [endA - start, endB - start];
    if (rows * cols > 0 && rows * cols <= 1_000_000) {
      // The longest run of nodes written alike.
      const best = Array.from({ length: rows + 1 }, () => new Uint32Array(cols + 1));
      const of = (i: number, j: number) => best[i]?.[j] ?? 0;
      for (let i = rows - 1; i >= 0; i--)
        for (let j = cols - 1; j >= 0; j--)
          (best[i] as Uint32Array)[j] =
            x[start + i] === y[start + j]
              ? of(i + 1, j + 1) + 1
              : Math.max(of(i + 1, j), of(i, j + 1));
      for (let i = 0, j = 0; i < rows && j < cols; )
        if (x[start + i] === y[start + j]) match(start + i++, start + j++);
        else if (of(i + 1, j) >= of(i, j + 1)) i++;
        else j++;
    }
    let free = 0;
    for (let j = 0; j < b.length; j++) {
      const taken = on[j] ?? -1;
      if (taken >= 0) {
        free = taken + 1;
        continue;
      }
      const next = on.find((one, k) => k > j && one >= 0) ?? a.length;
      for (let i = free; i < next; i++)
        if (kind(a[i] as Node) === kind(b[j] as Node)) {
          match(i, j);
          free = i + 1;
          break;
        }
    }
    return { on, alike };
  }
  /** Whether every element being typed in has its place in the file written, before anything moves. */
  function holds(from: Element, to: Element, held: Words[]): boolean {
    if (!held.some((one) => one.el !== from && from.contains(one.el))) return true;
    const [a, b] = [theirs(from), theirs(to)];
    const { on, alike } = pairs(a, b, held);
    return a.every((node, i) => {
      if (!held.some((one) => node.contains(one.el))) return true;
      const j = on.indexOf(i);
      if (j < 0) return false;
      return alike[j] || holds(node as Element, b[j] as Element, held);
    });
  }
  /** An element written as this one is: its places alone may differ. */
  function renumber(from: Element, to: Element, held: Words[]) {
    const number = (one: Element, by: Element | undefined) => {
      const now = by?.getAttribute("data-cb-at");
      // One the parser made (a stray `</p>`) has none: its old one would name another element.
      if (!now) one.removeAttribute("data-cb-at");
      else if (one.getAttribute("data-cb-at") !== now) one.setAttribute("data-cb-at", now);
    };
    number(from, to);
    if (held.some((one) => one.el === from)) return;
    const inside = to.querySelectorAll("*");
    from.querySelectorAll("*").forEach((one, k) => {
      number(one, inside[k]);
    });
  }
  function dress(from: Element, to: Element) {
    for (const { name } of [...from.attributes])
      if (!to.hasAttribute(name) && !(from === editing && name === "contenteditable"))
        from.removeAttribute(name);
    for (const one of to.attributes)
      if (from.getAttribute(one.name) !== one.value) from.setAttributeNode(one.cloneNode() as Attr);
  }
  /** Makes an element of the page what the file says, whatever stays the same left untouched. */
  function become(from: Element, to: Element, held: Words[]) {
    dress(from, to);
    const typed = held.find((one) => one.el === from);
    if (typed) {
      // Its words changed on both sides: the person's stay, theirs is the last word on the file.
      const kept = clean(typed.el) !== typed.was;
      typed.was = clean(to as Shown);
      if (kept) return;
    }
    const [a, b] = [theirs(from), theirs(to)];
    const { on, alike } = pairs(a, b, held);
    const ours = [...from.childNodes].find((one) => !a.includes(one)) ?? null;
    a.forEach((node, i) => {
      if (!on.includes(i)) node.parentNode?.removeChild(node);
    });
    let after: Node | null = ours;
    for (let j = b.length - 1; j >= 0; j--) {
      const to1 = b[j] as Node,
        node = a[on[j] ?? -1];
      if (!node) {
        after = from.insertBefore(document.importNode(to1, true), after);
        continue;
      }
      if (node instanceof Element) {
        if (alike[j]) renumber(node, to1 as Element, held);
        else become(node, to1 as Element, held);
      } else if (node.nodeValue !== to1.nodeValue) node.nodeValue = to1.nodeValue;
      after = node;
    }
  }
  /** The element of a file whose words are those an element had here, when no other could be it. */
  function placeIn(next: Document, { el, was }: Words): Words["place"] {
    const alike = (from: Document) =>
      [...from.querySelectorAll<Shown>(`${el.localName}[data-cb-at]`)].filter(
        (one) => one === el || clean(one) === was,
      );
    const [here, there] = [alike(document), alike(next)];
    const found = here.length === there.length ? there[here.indexOf(el)] : undefined;
    return found ? { at: at(found), sha256: sha(next) } : null;
  }
  async function update({ n, url, again, refused }: Update) {
    asked = n;
    leaving = -1;
    if (refused) owed.push(...sent.splice(0, 1));
    let next: Document | null = null;
    if (editing || sent.length + owed.length > 0 || (!again && plain(document))) {
      // biome-ignore lint/style/noRestrictedGlobals: this source runs alone in the page, where fetchWithin() is not; it has its deadline.
      const text = await fetch(url, { signal: AbortSignal.timeout(READ_MS) }).then(
        (one) => (one.ok ? one.text() : ""),
        () => "",
      );
      if (text) next = new DOMParser().parseFromString(text, "text/html");
    }
    // Written again meanwhile: that update answers for both, the words refused here with it.
    if (asked !== n) return;
    const to = next && sha(next);
    // Refused by the very file it named: the change itself was, and the page goes back to the file.
    const mine = owed.flatMap(({ words, sha256 }) => (words && to && sha256 !== to ? [words] : []));
    owed = [];
    const typed: Words | null = editing && { el: editing, was: before, place: null };
    const held = [typed, ...mine, ...sent.map((one) => one.words)].filter((one) => one !== null);
    // The file is the one shown, so what changed is something it loads.
    const news = to !== sha() || to === early || refused;
    if (
      next &&
      to &&
      news &&
      !again &&
      plain(document) &&
      plain(next) &&
      loads(document) === loads(next) &&
      holds(document.body, next.body, held)
    ) {
      early = to !== sha() && refused ? to : "";
      displaced = false;
      undress();
      become(document.head, next.head, []);
      dress(document.documentElement, next.documentElement);
      become(document.body, next.body, held);
      script()?.setAttribute("data-sha", to);
      if (typed) before = typed.was;
      [sel = null, ...also] = [sel, ...also].filter((one) => one?.isConnected) as Shown[];
      if (aimed && !aimed.isConnected) hover(null);
      cover();
      draw();
      for (const words of mine) sendWords({ ...words, place: null });
      answer(n, true);
      return;
    }
    leaving = n;
    if (next && typed) rebased = placeIn(next, typed);
    for (const words of mine) {
      const place = next && placeIn(next, words);
      if (place) sendWords({ ...words, place });
    }
    leave();
  }
  /** What the pointer there is on: a player, which takes it itself, or what a press would select. */
  function look(x: number, y: number) {
    const live = alive(under(x, y));
    if (live !== onLive) {
      onLive = live;
      cover();
    }
    hover(live ? null : aim(x, y));
  }
  /**
   * Scrolls the page to where the one before it was. Its height is known once what it loads is there,
   * and its scripts may add to it a little later (a section pinned): tried each frame until it holds,
   * or a person moves it.
   */
  function resume(left: number, top: number) {
    let until = Number.POSITIVE_INFINITY,
      theirs = false;
    const acts = ["wheel", "pointerdown", "keydown", "touchstart"];
    const stop = () => {
      theirs = true;
    };
    for (const one of acts) addEventListener(one, stop, { capture: true, once: true });
    const back = () => {
      if (until === Number.POSITIVE_INFINITY && document.readyState === "complete")
        until = performance.now() + GROW_MS;
      if (!theirs) scrollTo({ left, top, behavior: "instant" });
      const there = Math.abs(scrollX - left) < 1 && Math.abs(scrollY - top) < 1;
      // Loading, it may still be laid out anew above where it stands.
      if (!theirs && performance.now() < until && !(there && until < Number.POSITIVE_INFINITY))
        requestAnimationFrame(back);
      else for (const one of acts) removeEventListener(one, stop, { capture: true });
    };
    back();
  }
  /** On show in the player: where it stands there is told, each time it changes. */
  let onShow = false,
    standing = "";
  function stand() {
    if (!onShow) return;
    const px = (one: number) => Math.max(0, Math.min(1e6, Math.round(one)));
    const at = {
      x: px(scrollX),
      y: px(scrollY),
      w: px(innerWidth),
      h: px(document.documentElement.scrollHeight),
    };
    const told = JSON.stringify(at);
    if (told === standing) return;
    standing = told;
    post({ type: "stands", at });
  }
  for (const one of ["scroll", "resize", "load"]) addEventListener(one, stand);
  /** What the prototype's screens share (PRO-16), each value as its JSON text. */
  let shared = new Map<string, string>(),
    /** The board told this page what they share; no board does but the player's. */
    joined = false,
    sharing: ReturnType<typeof setTimeout> | undefined,
    word = 0;
  /** The keys changed here and not told yet, and the word that last told each, until the board holds it. */
  const changed = new Set<string>(),
    words = new Map<string, number>();
  function share(name: string, value: unknown) {
    const key = String(name),
      text: string | undefined = JSON.stringify(value),
      next = new Map(shared);
    if (text === undefined) next.delete(key);
    else next.set(key, text);
    let weight = 0;
    for (const [one, held] of next) weight += one.length + held.length;
    // As the browser's own storage does.
    if (!/^[a-z][\w.-]{0,63}$/i.test(key) || next.size > SHARED_KEYS || weight > SHARED)
      throw new RangeError(
        `boardy.state keeps ${SHARED_KEYS} keys, letters first, and ${SHARED} characters in all`,
      );
    if (shared.get(key) === text) return;
    shared = next;
    changed.add(key);
    sharing ??= setTimeout(shareNow, SHARE_MS);
  }
  /** Tells the board what changed here since, and the page that it did. */
  function shareNow() {
    clearTimeout(sharing);
    sharing = undefined;
    if (joined) {
      // Those taken out first, to make room, no more of them at once than a message takes.
      const gone = [...changed].filter((key) => !shared.has(key));
      while (gone.length > 0) tellShared(gone.splice(0, SHARED_KEYS));
      tellShared([...changed].filter((key) => shared.has(key)));
      changed.clear();
    }
    dispatchEvent(new Event("boardy:state"));
  }
  function tellShared(keys: string[]) {
    if (keys.length === 0) return;
    word++;
    for (const key of keys) words.set(key, word);
    const changes = Object.fromEntries(keys.map((key) => [key, shared.get(key) ?? null]));
    post({ type: "state", n: word, changes });
  }
  function join(d: Told) {
    const next = new Map<string, string>();
    for (const [key, text] of Object.entries(d.values)) {
      try {
        JSON.parse(text);
        next.set(key, text);
      } catch {
        // Another page wrote it, by no script of ours.
      }
    }
    for (const key of new Set([...changed, ...words.keys()])) {
      // Changed here since, it is newer than what the board told; set as the page loaded, before it
      // was told anything, it gives way.
      const newer = joined ? changed.has(key) || (words.get(key) ?? 0) > d.seen : !next.has(key);
      const own = shared.get(key);
      if (!newer) {
        changed.delete(key);
        words.delete(key);
      } else if (own === undefined) next.delete(key);
      else next.set(key, own);
    }
    const same =
      joined &&
      next.size === shared.size &&
      [...next].every(([key, one]) => shared.get(key) === one);
    joined = true;
    shared = next;
    if (!same || changed.size > 0) shareNow();
  }
  /** Whether an event of the pointer is the board's: a person's, on a page not in use. */
  function isBoards(e: Event): boolean {
    return e.isTrusted && onBoard && !u;
  }
  /** How far the pointer went from a point, as the person sees it. */
  function gone(e: PointerEvent, from: { x: number; y: number }): number {
    return Math.hypot(e.clientX - from.x, e.clientY - from.y) * scale;
  }
  function down(e: PointerEvent) {
    if (press?.sent) tell("release", press.ev);
    drag = null;
    press = { x: e.clientX, y: e.clientY, sent: false, ev: e };
    if (!ed) {
      press.sent = true;
      tell("press", e);
    }
  }
  function hear(d: ScreenCommand) {
    if (d.type === "glance") {
      g = d.on;
      from = d.on ? d.at : null;
      onBoard = true;
      // The pointer gone, what is selected still answers its keys.
      if (d.on) ed = d.edit;
      onLive = false;
      if (!g) hover(null);
      else if (!ed && sel && !editing) pick(null);
      cover();
      // Read before the pointer's first event here: a press on a player that no move came before in
      // the page is the player's.
      if (d.on && d.at && ed && !editing && !press && !drag) look(d.at.x, d.at.y);
      const made = ahead;
      ahead = null;
      if (!d.on || !made || performance.now() - made.at > AHEAD_MS) return;
      down(made.down);
      if (made.up) up(made.up);
    } else if (d.type === "scale") {
      if (d.scale > 0) scale = d.scale;
    } else if (d.type === "use") {
      u = d.on;
      ahead = null;
    } else if (d.type === "unpick") {
      // Pressed elsewhere: the words typed are kept, and the board waits for them.
      done();
      pick(null);
    } else if (d.type === "sha") {
      if (sent.shift()?.moves) displaced = true;
      // Its places are those of the file before: a change named against it is refused, and its words
      // sent again where they stand now, never written over another element's.
      if (!displaced) {
        early = d.sha256;
        script()?.setAttribute("data-sha", d.sha256);
      }
      leave();
    } else if (d.type === "update") void update(d);
    else if (d.type === "paint") paint(d.n, d.whole, d.stayed);
    else if (d.type === "scroll") resume(d.x, d.y);
    else if (d.type === "pick") {
      const all = placed(d.sha256, d.at);
      if (all.length === 0) return;
      done();
      choose(all);
    } else if (d.type === "hover") {
      clearTimeout(waiting);
      aimed = d.at === null ? null : (placed(d.sha256, [d.at])[0] ?? null);
      outline(aimed);
    } else if (d.type === "preview") preview(d);
    else if (d.type === "show") show(d.when);
    else if (d.type === "enter") {
      if (!d.back) scrollTo({ left: 0, top: 0, behavior: "instant" });
      dispatchEvent(new Event("boardy:shown"));
      onShow = true;
      standing = "";
      stand();
    } else if (d.type === "state") join(d);
  }
  addEventListener("message", (e) => {
    if (e.source !== parent || e.data?.type !== "boardy:port" || e.data.v !== 1) return;
    port?.close();
    port = e.ports[0] ?? null;
    if (!port) return;
    port.onmessage = (one) => hear(one.data);
    outlined = "";
    spaced = "";
    joined = false;
    // Told through the port before, which the board may have closed.
    for (const key of words.keys()) changed.add(key);
    words.clear();
    const late = unsaid;
    // Said ready again meanwhile, another port comes, and this one is closed already.
    if (--readies < 1) unsaid = null;
    if (late) post(late);
  });
  addEventListener("blur", () => {
    if (editing) pick(done());
    if (press?.sent) tell("release", press.ev);
    press = null;
    drag = null;
  });
  document.addEventListener(
    "click",
    (e) => {
      if (editing?.contains(elementOf(e.target))) return;
      if (isBoards(e) && !alive(e.target)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      if (elementOf(e.target)?.closest("[data-cb-close]")) {
        e.preventDefault();
        // What a state opened over the page is closed as the screen itself would be.
        if (!document.documentElement.hasAttribute("data-cb-state") || !showOwn(null))
          post({ type: "close" });
        return;
      }
      const a = elementOf(e.target)?.closest("a[href]");
      if (!a) return;
      const h = a.getAttribute("href") || "";
      if (h.charAt(0) === "#") {
        if (showOwn(h.slice(1))) e.preventDefault();
        return;
      }
      const m = /^(?:\.\/)?([a-z0-9][a-z0-9._-]*\.html)(?:\?[^#]*)?(?:#(.*))?$/.exec(h);
      e.preventDefault();
      if (!m) return;
      const word = (name: string) => a.getAttribute(name)?.slice(0, 20);
      // From tab to tab, an app changes at once.
      const tab = a.closest("nav,[role=navigation],[role=tablist]") ? "none" : undefined;
      const words = {
        transition: word("data-cb-transition") ?? tab,
        over: word("data-cb-over"),
        when: m[2],
      };
      post({ type: "open", path: m[1] ?? "", ...(words as LinkWords) });
    },
    true,
  );
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (editing) {
        if (editing.contains(elementOf(e.target))) return;
        pick(done());
      }
      if (!isBoards(e) || e.button !== 0 || alive(e.target)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (g) down(e);
      else ahead = { down: e, up: null, at: performance.now() };
    },
    true,
  );
  document.addEventListener(
    "pointermove",
    (e) => {
      if (from && e.isTrusted && gone(e, from) > MOVED) {
        from = null;
        post({ type: "moved" });
      }
      if (drag && sel) {
        sel.style.left = `${drag.l + e.clientX - drag.x}px`;
        sel.style.top = `${drag.t + e.clientY - drag.y}px`;
        draw();
        return;
      }
      if (press) {
        if (!press.sent) {
          if (gone(e, press) < SLOP) return;
          const cs = sel?.contains(under(press.x, press.y)) ? getComputedStyle(sel) : null;
          if (cs && (cs.position === "absolute" || cs.position === "fixed")) {
            drag = {
              x: press.x,
              y: press.y,
              l: parseFloat(cs.left) || 0,
              t: parseFloat(cs.top) || 0,
            };
            press = null;
            return;
          }
          press.sent = true;
          pick(null);
          tell("press", press.ev);
        }
        e.preventDefault();
        e.stopImmediatePropagation();
        tellMove(e);
        return;
      }
      // A player keeps the pointer until the button held on it is let go.
      if (!g || !ed || editing || e.buttons !== 0) return;
      look(e.clientX, e.clientY);
    },
    true,
  );
  function up(e: PointerEvent) {
    if (!e.isTrusted) return;
    if (drag && sel) {
      const cs = getComputedStyle(sel);
      const [left, top] = [parseFloat(cs.left) || 0, parseFloat(cs.top) || 0];
      send([{ kind: "place", at: at(sel), left, top }]);
      drag = null;
      return;
    }
    if (ahead && !ahead.up) {
      ahead.up = e;
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (!press) return;
    const p = press;
    press = null;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (p.sent) {
      tell("release", e);
      return;
    }
    // Dragged before this page heard that it has the pointer: nothing moved, and it is no click.
    if (gone(e, p) >= SLOP) return;
    const now = Date.now(),
      el = aim(p.x, p.y);
    const quick =
      lastClick && lastClick.el === el && now - lastClick.t < 400 && gone(e, lastClick) < 2 * SLOP;
    lastClick = { t: now, x: e.clientX, y: e.clientY, el: el };
    if (quick && el) {
      // A second press goes into what the first took: its words to type in, or the piece itself.
      const piece = seen(under(p.x, p.y)) ?? el;
      if (writes(piece) && (piece === sel || whole(piece) === sel)) {
        lastClick = null;
        edit(piece, { x: e.clientX, y: e.clientY });
      } else pick(piece);
      return;
    }
    if (!el) {
      pick(null);
      post({ type: "screen" });
      return;
    }
    pick(el);
  }
  document.addEventListener("pointerup", up, true);
  document.addEventListener("pointercancel", up, true);
  document.addEventListener(
    "contextmenu",
    (e) => {
      if (!g || editing || alive(e.target)) return;
      e.preventDefault();
      tell("menu", e);
    },
    true,
  );
  // What the veil takes, the page never hears: an effect that follows the pointer would move what
  // is aimed at. Nor of a press come ahead, which the veil had no word to take: a field would have
  // the keyboard. Last, so what this script reads of it is read first.
  for (const type of [
    "pointermove",
    "pointerover",
    "pointerout",
    "mousemove",
    "mouseover",
    "mouseout",
    "mousedown",
    "mouseup",
    "dblclick",
    "contextmenu",
  ])
    document.addEventListener(
      type,
      (e) => {
        const isAhead = ahead !== null && e.isTrusted;
        if (isAhead) e.preventDefault();
        if (isAhead || e.target === veil) e.stopImmediatePropagation();
      },
      true,
    );
  document.addEventListener(
    "keydown",
    (e) => {
      const command = (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey;
      if (onBoard && !u && command && e.key.toLowerCase() === "k") {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (editing) pick(done());
        post({ type: "palette" });
        return;
      }
      if (editing) {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopImmediatePropagation();
          pick(done());
          return;
        }
        if (e.key === "Enter") {
          e.preventDefault();
          document.execCommand("insertLineBreak");
          return;
        }
        if ((e.metaKey || e.ctrlKey) && /^[biu]$/i.test(e.key)) e.preventDefault();
        return;
      }
      if (sel && ed && (e.key === "Delete" || e.key === "Backspace")) {
        e.preventDefault();
        const all = [sel, ...also];
        send(all.map((one) => ({ kind: "remove", at: at(one) })));
        for (const one of all) one.remove();
        pick(null);
        return;
      }
      if (sel && ed && e.key === "Enter" && writes(sel)) {
        e.preventDefault();
        edit(sel, null);
        return;
      }
      if (e.key === "Escape") {
        if (sel) {
          const holder = up1(sel);
          pick(holder);
          if (!holder) post({ type: "screen" });
          return;
        }
        post({ type: "escape" });
        return;
      }
      // A tool's key, the keyboard being here since a press: the board's, but in a field of a player.
      if (sel && ed && !u && !alive(e.target) && !e.metaKey && !e.ctrlKey && !e.altKey)
        if (e.key.length === 1) post({ type: "key", key: e.key.toLowerCase() as ToolLetter });
    },
    true,
  );
  document.addEventListener(
    "paste",
    (e) => {
      if (!editing) return;
      e.preventDefault();
      document.execCommand(
        "insertText",
        false,
        e.clipboardData ? e.clipboardData.getData("text/plain") : "",
      );
    },
    true,
  );
  document.addEventListener(
    "drop",
    (e) => {
      if (editing) e.preventDefault();
    },
    true,
  );
  document.addEventListener(
    "input",
    () => {
      if (editing) draw();
    },
    true,
  );
  addEventListener("scroll", draw, true);
  function scrolls(t: EventTarget | null, dx: number, dy: number): boolean {
    for (
      let el = elementOf(t) ?? document.scrollingElement;
      el;
      el = el === document.scrollingElement ? null : (el.parentElement ?? document.scrollingElement)
    ) {
      const s = el === document.scrollingElement,
        cs = getComputedStyle(el),
        oy = s || /(auto|scroll)/.test(cs.overflowY),
        ox = s || /(auto|scroll)/.test(cs.overflowX);
      if (
        oy &&
        ((dy > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1) ||
          (dy < 0 && el.scrollTop > 0))
      )
        return true;
      if (
        ox &&
        ((dx > 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 1) ||
          (dx < 0 && el.scrollLeft > 0))
      )
        return true;
    }
    return false;
  }
  document.addEventListener(
    "wheel",
    (e) => {
      const pinch = e.ctrlKey || e.metaKey;
      // Begun as the board had handed it the pointer, the rest of the gesture comes here whatever the
      // board took back since.
      if (!onBoard && !(pinch && framed)) return;
      if (u && !pinch && scrolls(e.target, e.deltaX, e.deltaY)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      tellWheel(e);
    },
    { capture: true, passive: false },
  );
  if (framed) {
    // Safari's pinch: a trackpad's is the board's, told as the wheel with Ctrl held other browsers
    // send; under fingers, on a glass, it is nobody's.
    let grown = 1;
    const pinched = (e: Event) => {
      e.preventDefault();
      const { type, scale, clientX, clientY } = e as Event & Placed & { scale: number };
      if (type === "gesturechange" && scale > 0 && matchMedia("(pointer: fine)").matches) {
        const held = { shiftKey: false, ctrlKey: true, metaKey: false, altKey: false };
        const deltaY = -100 * Math.log(scale / grown);
        tellWheel({ clientX, clientY, ...held, deltaX: 0, deltaY, deltaMode: 0 });
      }
      grown = scale > 0 ? scale : 1;
    };
    document.addEventListener("gesturestart", pinched);
    document.addEventListener("gesturechange", pinched);
  }
  // The browser says with it whether the person pressed here, what the board follows a link for: as
  // the press goes in, since a page that takes the display or the pointer on it spends it.
  const vouched = { targetOrigin: "*", includeUserActivation: true };
  if (framed)
    for (const type of ["pointerdown", "pointerup", "keydown"])
      addEventListener(type, () => parent.postMessage({ type: "boardy:act" }, vouched), true);
  // Said to a script that came after the board's first word, and where no board says any.
  addEventListener("load", () => dispatchEvent(new Event("boardy:state")));
  ready();
  // Last, and assigned: a page may have a `var boardy` of its own, which nothing defines again.
  Object.assign(window, {
    boardy: {
      state: {
        get: (key: string) => {
          const text = shared.get(String(key));
          return text === undefined ? undefined : JSON.parse(text);
        },
        set: share,
      },
    },
  });
}
