/** Whether the browser zoomed the page itself (a pinch it was left), which a pinch out undoes. */
export const zoomedByBrowser = (): boolean =>
  typeof window !== "undefined" && (window.visualViewport?.scale ?? 1) > 1.001;

/**
 * Whether a wheel is the trackpad's way back from the browser's zoom, left to it: a pinch out, or
 * the double tap of two fingers, a wheel that moves by nothing.
 */
export const undoesBrowserZoom = (event: WheelEvent): boolean =>
  zoomedByBrowser() && event.deltaY >= 0;

/**
 * Keeps a trackpad's pinch from zooming the page itself, from before the board's engine is there
 * and where there is none (the prototype's page). Zoomed anyway, by a pinch over a screen whose page
 * was on its way, the page says so (`data-page-zoomed`): its frames let the pointer go
 * (`globals.css`), since a screen's page stops every pinch, the one that undoes the zoom included.
 */
export function guardPageZoom(): () => void {
  const pinched = (event: Event) => {
    if (event instanceof WheelEvent) {
      if (!(event.ctrlKey || event.metaKey) || undoesBrowserZoom(event)) return;
    } else {
      // Safari's gesture, a trackpad's; under a finger it is how a phone's page is enlarged.
      if (!window.matchMedia("(pointer: fine)").matches) return;
      if (zoomedByBrowser() && ((event as Event & { scale?: number }).scale ?? 1) < 1) return;
    }
    event.preventDefault();
  };
  const resized = () =>
    document.documentElement.toggleAttribute("data-page-zoomed", zoomedByBrowser());
  const view = window.visualViewport;
  window.addEventListener("wheel", pinched, { capture: true, passive: false });
  window.addEventListener("gesturestart", pinched, { passive: false });
  window.addEventListener("gesturechange", pinched, { passive: false });
  view?.addEventListener("resize", resized);
  resized();
  return () => {
    window.removeEventListener("wheel", pinched, true);
    window.removeEventListener("gesturestart", pinched);
    window.removeEventListener("gesturechange", pinched);
    view?.removeEventListener("resize", resized);
    document.documentElement.removeAttribute("data-page-zoomed");
  };
}
