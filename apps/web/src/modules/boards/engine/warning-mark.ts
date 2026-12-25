/**
 * The mark of a screen its drawing could not show whole, laid as plain DOM into the host the live
 * layer made beside its name, as the layer lays its cursors and pins: no React inside the engine.
 * A small triangle the keyboard reaches, its sentence its accessible name, and a tooltip of the
 * kit's look under the pointer or the focus, closed on blur and Escape. The phone's list shows the same mark as a component
 * (`components/screen-warning-mark.tsx`).
 */
const TRIANGLE =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="size-3.5"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>';

const TIP =
  "pointer-events-none fixed z-50 w-fit max-w-xs rounded-item bg-foreground px-2 py-1 type-caption text-background";

/** What the mark takes at the end of a name's line, in CSS pixels: its side, and a gap before it. */
export const MARK_ROOM = 20;

export function mountWarningMark(host: HTMLElement, sentence: string): () => void {
  const mark = document.createElement("span");
  mark.setAttribute("role", "img");
  mark.setAttribute("aria-label", sentence);
  mark.tabIndex = 0;
  mark.className =
    "pointer-events-auto inline-grid size-4 shrink-0 place-items-center rounded-item text-warning-text outline-none focus-visible:focus-ring";
  mark.innerHTML = TRIANGLE;
  let tip: HTMLDivElement | null = null;
  const show = () => {
    if (tip) return;
    tip = document.createElement("div");
    tip.setAttribute("role", "tooltip");
    tip.dataset.slot = "tooltip-content";
    tip.className = TIP;
    tip.textContent = sentence;
    document.body.append(tip);
    const at = mark.getBoundingClientRect();
    const box = tip.getBoundingClientRect();
    const left = Math.min(
      Math.max(8, at.left + at.width / 2 - box.width / 2),
      innerWidth - box.width - 8,
    );
    tip.style.left = `${left}px`;
    tip.style.top = `${Math.max(8, at.top - box.height - 6)}px`;
  };
  const hide = () => {
    tip?.remove();
    tip = null;
  };
  mark.addEventListener("pointerenter", show);
  mark.addEventListener("pointerleave", () => {
    if (document.activeElement !== mark) hide();
  });
  mark.addEventListener("focus", show);
  mark.addEventListener("blur", hide);
  mark.addEventListener("keydown", (event) => {
    if (event.key === "Escape") hide();
  });
  host.append(mark);
  return () => {
    hide();
    mark.remove();
  };
}
