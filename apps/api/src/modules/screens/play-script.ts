/**
 * Runs in every screen the prototype's player shows (`?play=1`), after `page-script.ts`, and in none
 * on the board: it gives a drawn page the behaviours of an app that no one writes in a mock-up
 * (PRO-17). It carries its own source, reads nothing outside itself, says nothing to the player, and
 * leaves alone what the page does by itself.
 */
export function playScript(): void {
  /** A window no wider is a phone's: a hand scrolls it. */
  const PHONE = 500,
    /** And no wider, a tablet's: past it, no bar of tabs stands at the foot. */
    HAND = 1000,
    /** A page that asks for so many times a phone's window was never laid for one. */
    WIDE = 1.5,
    /** How far from the page's end a bar laid at its foot may stand. */
    FOOT = 64,
    /** A bar is no taller, against the window; what fades the page under it, no more than half. */
    BAR = 0.25,
    VEIL = 0.5,
    /** How far a press goes before it is a hand that scrolls. */
    SLOP = 6,
    /** How long a press has to change something, or it did nothing. */
    ANSWER_MS = 120,
    LINKS = 'a[href$=".html"],a[href*=".html#"],[data-cb-close]';

  function page(): Element {
    return document.scrollingElement ?? document.documentElement;
  }

  /**
   * A computer's page in a phone's window is shown whole, drawn smaller, as a phone's browser does.
   * One a little too wide is left as it is: that is a fault to see.
   */
  function fit() {
    const { style } = document.documentElement;
    style.zoom = "";
    if (innerWidth > PHONE) return;
    const { scrollWidth } = page();
    if (scrollWidth > innerWidth * WIDE) style.zoom = String(innerWidth / scrollWidth);
  }
  fit();
  for (const type of ["DOMContentLoaded", "load", "resize"]) addEventListener(type, fit);

  // Bars.

  const pinned = new WeakSet<Element>();
  /** How far an element's foot is from the page's end. */
  function toEnd(el: Element): number {
    return page().scrollHeight - page().scrollTop - el.getBoundingClientRect().bottom;
  }
  function atFoot(el: Element, tallest: number): boolean {
    const { height } = el.getBoundingClientRect(),
      left = toEnd(el);
    return height > 0 && height <= tallest * innerHeight && left > -2 && left <= FOOT;
  }
  function hold(el: HTMLElement) {
    const r = el.getBoundingClientRect(),
      foot = Math.max(0, Math.round(toEnd(el))),
      was = el.style.cssText;
    const lay = (name: string, value: string) => el.style.setProperty(name, value, "important");
    pinned.add(el);
    if (getComputedStyle(el).position !== "absolute") {
      lay("position", "sticky");
      lay("bottom", `${foot}px`);
      if (getComputedStyle(el).zIndex === "auto") lay("z-index", "10");
      return;
    }
    // By its two sides, so it follows a window that is turned.
    lay("position", "fixed");
    lay("top", "auto");
    lay("bottom", `${foot}px`);
    lay("left", `${r.left}px`);
    lay("right", `${document.documentElement.clientWidth - r.right}px`);
    lay("width", "auto");
    lay("transform", "none");
    lay("margin", "0");
    // Held by what is turned or scaled, it follows that and not the window: left as it was drawn.
    if (Math.abs(innerHeight - foot - el.getBoundingClientRect().bottom) > 2)
      el.style.cssText = was;
  }
  /**
   * A bar of tabs drawn at the foot of a page longer than its window stands at the window's foot, with
   * what fades the page under it: a page drawn whole on the board has it at its very end. One laid in
   * the page's flow is a bar of tabs by its icons, or it may be a site's footer.
   */
  function pin() {
    if (innerWidth > HAND || page().scrollHeight <= innerHeight + 1) return;
    for (const nav of document.querySelectorAll("nav,[role=navigation],[role=tablist]")) {
      if (nav.closest('[data-cb-pin="none"]') || !atFoot(nav, BAR)) continue;
      let bar = nav as HTMLElement;
      for (
        let p = bar.parentElement;
        p && p !== document.body && atFoot(p, BAR);
        p = p.parentElement
      )
        bar = p;
      const { position } = getComputedStyle(bar);
      const wide = bar.getBoundingClientRect().width >= document.documentElement.clientWidth * 0.6;
      if (!wide || pinned.has(bar) || position === "fixed" || position === "sticky") continue;
      const tabs = [...nav.querySelectorAll("a,button,[role=tab]")];
      const drawn = tabs.length > 1 && tabs.every((one) => one.querySelector("svg,img"));
      if (position !== "absolute" && !drawn) continue;
      const beside = [...(bar.parentElement?.children ?? [])].filter(
        (one): one is HTMLElement =>
          one instanceof HTMLElement &&
          one !== bar &&
          !pinned.has(one) &&
          getComputedStyle(one).position === "absolute" &&
          one.textContent?.trim() === "" &&
          atFoot(one, VEIL),
      );
      for (const one of [bar, ...beside]) hold(one);
    }
  }
  pin();
  addEventListener("DOMContentLoaded", pin);
  addEventListener("load", pin);

  // A hand on a phone's page: what a mouse drags, scrolls, and goes on as it is let go.

  let hand: { x: number; y: number; at: number; target: Element } | null = null,
    moving: { el: Element; across: boolean; speed: number; snap: string } | null = null,
    dragged = false,
    rolling = 0;
  const OWN =
    'input,textarea,select,video,audio,canvas,[contenteditable=""],[contenteditable=true],[draggable=true],[data-cb-live],[role=slider]';
  function scroller(from: Element, across: boolean): Element | null {
    for (let el: Element | null = from; el && el !== document.body; el = el.parentElement) {
      const cs = getComputedStyle(el),
        flows = across ? cs.overflowX : cs.overflowY,
        room = across ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight;
      if (room > 1 && (flows === "auto" || flows === "scroll")) return el;
    }
    return across || page().scrollHeight <= innerHeight + 1 ? null : page();
  }
  function scrollBack() {
    if (moving?.el instanceof HTMLElement) moving.el.style.scrollSnapType = moving.snap;
    moving = null;
  }
  function glide() {
    const held = moving;
    if (!held) return;
    const { el, across, snap } = held;
    let { speed } = held,
      last = performance.now();
    // Laid by steps, its own rule says where it stops.
    if (snap !== "none" && getComputedStyle(el).scrollSnapType !== snap) {
      const on = speed * 180;
      scrollBack();
      el.scrollBy({ [across ? "left" : "top"]: on, behavior: "smooth" });
      return;
    }
    const step = (now: number) => {
      const ms = Math.min(48, now - last);
      last = now;
      if (across) el.scrollLeft += speed * ms;
      else el.scrollTop += speed * ms;
      speed *= 0.996 ** ms;
      if (Math.abs(speed) > 0.03) rolling = requestAnimationFrame(step);
      else scrollBack();
    };
    rolling = requestAnimationFrame(step);
  }
  window.addEventListener(
    "pointerdown",
    (e) => {
      cancelAnimationFrame(rolling);
      if (moving) scrollBack();
      dragged = false;
      hand = null;
      const target = e.target instanceof Element ? e.target : null;
      if (e.pointerType !== "mouse" || e.button !== 0 || innerWidth > PHONE) return;
      if (target && !target.closest(OWN))
        hand = { x: e.clientX, y: e.clientY, at: performance.now(), target };
    },
    true,
  );
  window.addEventListener(
    "pointermove",
    (e) => {
      if (!hand) return;
      if (e.buttons === 0) return letGo();
      const [dx, dy] = [e.clientX - hand.x, e.clientY - hand.y];
      if (!moving) {
        if (Math.hypot(dx, dy) < SLOP) return;
        const across = Math.abs(dx) > Math.abs(dy),
          el = scroller(hand.target, across);
        if (!el) {
          hand = null;
          return;
        }
        const held = el instanceof HTMLElement ? el.style : null;
        moving = { el, across, speed: 0, snap: held?.scrollSnapType ?? "" };
        if (held && getComputedStyle(el).scrollSnapType !== "none") held.scrollSnapType = "none";
        dragged = true;
      }
      const now = performance.now(),
        by = moving.across ? -dx : -dy;
      if (moving.across) moving.el.scrollLeft += by;
      else moving.el.scrollTop += by;
      moving.speed = 0.7 * (by / Math.max(1, now - hand.at)) + 0.3 * moving.speed;
      hand = { ...hand, x: e.clientX, y: e.clientY, at: now };
    },
    true,
  );
  function letGo() {
    const rested = hand && performance.now() - hand.at > 80;
    hand = null;
    if (!moving) return;
    if (rested) moving.speed = 0;
    glide();
  }
  addEventListener("pointerup", letGo, true);
  addEventListener("pointercancel", letGo, true);
  // A slider or a carousel of the page's own took the pointer.
  addEventListener("gotpointercapture", () => {
    hand = null;
    if (moving) scrollBack();
  });
  for (const type of ["selectstart", "dragstart"])
    addEventListener(type, (e) => {
      if (hand) e.preventDefault();
    });

  // A press that does nothing shows what does something.

  function flash() {
    const seen = [...document.querySelectorAll(LINKS)].flatMap((el) => {
      const r = el.getBoundingClientRect();
      const inView = r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0;
      return inView && r.left < innerWidth ? [{ el, r }] : [];
    });
    for (const { el, r } of seen.slice(0, 60)) {
      const mark = document.createElement("div");
      mark.setAttribute("data-boardy", "hint");
      const round = getComputedStyle(el).borderRadius;
      mark.style.cssText = `position:fixed;z-index:2147483645;pointer-events:none;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;border-radius:${round === "0px" ? "8px" : round};background:rgb(37 99 235/.16);box-shadow:0 0 0 2px rgb(37 99 235/.7)`;
      document.documentElement.append(mark);
      mark
        .animate(
          [
            { opacity: 0 },
            { opacity: 1, offset: 0.2 },
            { opacity: 1, offset: 0.6 },
            { opacity: 0 },
          ],
          900,
        )
        .finished.finally(() => mark.remove());
    }
  }
  addEventListener(
    "click",
    (e) => {
      if (dragged) {
        dragged = false;
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      const target = e.target instanceof Element ? e.target : null;
      if (!e.isTrusted || !target) return;
      if (target.closest(`${LINKS},${OWN},label,summary,option`)) return;
      let answered = false;
      const changes = new MutationObserver(() => {
        answered = true;
      });
      changes.observe(document.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
      setTimeout(() => {
        changes.disconnect();
        if (!answered) flash();
      }, ANSWER_MS);
    },
    true,
  );

  /**
   * A form is sent nowhere from a sandbox, and its page is not even told: what its button would do is
   * done here, its fields checked first. `action="done.html"` opens that screen as a link does.
   */
  addEventListener("click", (e) => {
    const button = e.target instanceof Element ? e.target.closest("button,input") : null;
    if (!(button instanceof HTMLButtonElement || button instanceof HTMLInputElement)) return;
    const { form } = button;
    if (e.defaultPrevented || !form || !/^(submit|image)$/.test(button.type)) return;
    e.preventDefault();
    if (!form.noValidate && !button.formNoValidate && !form.reportValidity()) return;
    const sent = new SubmitEvent("submit", { bubbles: true, cancelable: true, submitter: button });
    const to = button.getAttribute("formaction") ?? form.getAttribute("action");
    if (!form.dispatchEvent(sent) || !to) return;
    const link = document.createElement("a");
    link.href = to;
    for (const { name, value } of form.attributes)
      if (name.startsWith("data-cb-")) link.setAttribute(name, value);
    link.hidden = true;
    form.append(link);
    link.click();
    link.remove();
  });

  // Loaded ahead of its turn, a page plays its entrance and its sounds as it is shown, not before.
  let entered = false;
  const waiting = new Set<HTMLMediaElement>();
  addEventListener(
    "play",
    (e) => {
      if (entered || !(e.target instanceof HTMLMediaElement)) return;
      e.target.pause();
      waiting.add(e.target);
    },
    true,
  );
  addEventListener("boardy:shown", () => {
    entered = true;
    for (const media of waiting) media.play().catch(() => {});
    waiting.clear();
    for (const one of document.getAnimations())
      if (one instanceof CSSAnimation && one.effect?.getComputedTiming().endTime !== Infinity) {
        one.currentTime = 0;
        one.play();
      }
  });
}

/**
 * What answers a finger in a played screen. Each rule weighs nothing (`:where`), so what the screen
 * says of its own buttons wins.
 */
export const PLAY_STYLE = `<style data-boardy="play">:where(html){-webkit-tap-highlight-color:transparent}:where(a[href],button,[role=button],[data-cb-close]){transition:scale .12s ease-out,opacity .12s ease-out}:where(a[href]:active,button:not(:disabled):active,[role=button]:active,[data-cb-close]:active){scale:.97;opacity:.85}@media (prefers-reduced-motion:reduce){:where(a[href]:active,button:not(:disabled):active,[role=button]:active,[data-cb-close]:active){scale:none}}@media (max-width:500px){:where(html,body,body *){scrollbar-width:none}:where(a[href],button,[role=button],img){-webkit-user-select:none;user-select:none;-webkit-user-drag:none}}</style>`;
