/**
 * Says where a surface grows from and goes back to: the middle of the control that opens it. Read as laid out, whatever scale the surface is drawn at meanwhile.
 */
export function growFrom(surface: HTMLElement | null, opener: string): void {
  const from = document.querySelector(opener)?.getBoundingClientRect();
  const frame = surface?.offsetParent?.getBoundingClientRect();
  if (!surface || !from || !frame) return;
  const x = from.left + from.width / 2 - frame.left - surface.offsetLeft;
  const y = from.top + from.height / 2 - frame.top - surface.offsetTop;
  surface.style.transformOrigin = `${Math.round(x)}px ${Math.round(y)}px`;
}
