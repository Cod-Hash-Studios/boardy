import { flushSync } from "react-dom";

/**
 * Changes the page with what carries a `view-transition-name` on both sides moving from one place
 * to the other; what carries none changes at once. A browser without view transitions changes the
 * page, and `globals.css` fades instead of moving for who asks for less motion. `name` gives the
 * names the page does not wear yet: applied first, so the browser sees each where it stands.
 */
export function morph(update: () => void, name?: () => void): void {
  if (name) flushSync(name);
  if (typeof document.startViewTransition !== "function") {
    update();
    return;
  }
  document.startViewTransition(() => flushSync(update));
}
