"use client";

import { type ReactNode, useEffect, useRef } from "react";
import { markDismissed } from "@/components/route-transition";
import { useRouter } from "@/i18n/navigation";
import {
  dragOpacity,
  type MotionTokens,
  readMotionTokens,
  releaseVelocity,
  rubberband,
  type Sample,
  shouldDismiss,
  springState,
} from "@/lib/motion";

/** Pixels a finger moves before the gesture is a drag or a scroll, never both. */
const LOCK = 10;
/** Pixels from the left edge where Safari's own Back takes the finger first. */
const EDGE = 20;
/** Below this distance and speed, a spring has arrived. */
const REST = { distance: 0.5, velocity: 10 };

type Phase =
  | { kind: "idle" }
  | { kind: "pending"; x: number; y: number; base: number; pointer: number }
  | { kind: "dragging"; x: number; base: number; pointer: number; samples: Sample[] }
  | { kind: "settling"; frame: number };

/** Whether the press lands in something that scrolls sideways and could still scroll toward the finger's right. */
function inScroller(target: EventTarget | null, root: HTMLElement): boolean {
  for (let node = target instanceof Element ? target : null; node && node !== root; ) {
    const { overflowX } = getComputedStyle(node);
    if (
      (overflowX === "auto" || overflowX === "scroll") &&
      node.scrollWidth > node.clientWidth &&
      node.scrollLeft > 0
    )
      return true;
    node = node.parentElement;
  }
  return false;
}

/**
 * A full-screen view a finger drags away to the right, on a touch screen: it follows the finger 1:1, past its left edge
 * with resistance, fading toward 0.6 across its width. Released past a
 * third of its width or thrown at the dismiss velocity, it leaves on the
 * default spring carrying the finger's velocity, then goes Back, the list
 * returning beneath it (`globals.css`, `dismiss`); otherwise it springs
 * home. A finger that lands while it moves takes it from where it is. A
 * vertical move scrolls the page, and a press in a sideways scroller that
 * can still scroll is the scroller's. Under reduced motion it follows the
 * finger, comes back without overshoot and leaves in a fade. A mouse and a
 * pen never drag it: they have Back.
 */
export function DragToDismiss({
  children,
  fallback,
}: {
  children: ReactNode;
  /** Where the view returns when nothing of the app lies behind it, a link opened in a new tab. */
  fallback: Parameters<ReturnType<typeof useRouter>["replace"]>[0];
}) {
  const ref = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const leave = useRef(() => {});
  leave.current = () => {
    const navigation = (window as { navigation?: { canGoBack?: boolean } }).navigation;
    if (navigation?.canGoBack ?? window.history.length > 1) {
      markDismissed();
      router.back();
    } else router.replace(fallback);
  };

  useEffect(() => {
    const view = ref.current;
    if (!view) return;
    let phase: Phase = { kind: "idle" };
    let offset = 0;
    // Read at the first touch, when the stylesheet is surely there, never at mount.
    let read: MotionTokens | undefined;
    const tokens = () => {
      if (!read) read = readMotionTokens();
      return read;
    };
    let dragged = false;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");

    const paint = (x: number) => {
      offset = x;
      view.style.transform = x === 0 ? "" : `translateX(${x}px)`;
      view.style.opacity = x === 0 ? "" : String(dragOpacity(x, view.offsetWidth));
    };

    const settle = (to: number, velocity: number, done?: () => void) => {
      const motion = tokens();
      // A view thrown back home overshoots a little, as it was thrown; never under reduced motion.
      const spring =
        !reduced.matches && to === 0 && velocity < -motion.dismissVelocity
          ? motion.flick
          : motion.spring;
      const from = offset;
      const start = performance.now();
      const tick = (now: number) => {
        const state = springState(spring, from, to, velocity, (now - start) / 1000);
        if (
          Math.abs(state.value - to) < REST.distance &&
          Math.abs(state.velocity) < REST.velocity
        ) {
          paint(to);
          phase = { kind: "idle" };
          done?.();
          return;
        }
        paint(state.value);
        phase = { kind: "settling", frame: requestAnimationFrame(tick) };
      };
      phase = { kind: "settling", frame: requestAnimationFrame(tick) };
    };

    const fadeOut = (done: () => void) => {
      const motion = tokens();
      view
        .animate([{ opacity: view.style.opacity || "1" }, { opacity: "0" }], {
          duration: motion.fade,
          easing: motion.fadeEasing,
          fill: "forwards",
        })
        .finished.then(done, done);
    };

    const onDown = (event: PointerEvent) => {
      if (event.pointerType !== "touch" || !event.isPrimary) return;
      if (phase.kind === "pending" || phase.kind === "dragging") return;
      if (phase.kind === "idle" && (event.clientX < EDGE || inScroller(event.target, view))) return;
      if (phase.kind === "settling") cancelAnimationFrame(phase.frame);
      dragged = false;
      phase = {
        kind: "pending",
        x: event.clientX,
        y: event.clientY,
        base: offset,
        pointer: event.pointerId,
      };
    };

    const onMove = (event: PointerEvent) => {
      if (phase.kind === "idle" || phase.kind === "settling") return;
      if (event.pointerId !== phase.pointer) return;
      if (phase.kind === "pending") {
        const dx = event.clientX - phase.x;
        const dy = event.clientY - phase.y;
        if (Math.abs(dy) > LOCK && Math.abs(dy) >= Math.abs(dx)) {
          if (phase.base !== 0) settle(0, 0);
          else phase = { kind: "idle" };
          return;
        }
        if (Math.abs(dx) < LOCK || (dx < 0 && phase.base === 0)) return;
        view.setPointerCapture(event.pointerId);
        dragged = true;
        phase = {
          kind: "dragging",
          x: phase.x,
          base: phase.base,
          pointer: phase.pointer,
          samples: [],
        };
      }
      const raw = phase.base + event.clientX - phase.x;
      paint(raw < 0 ? rubberband(raw, view.offsetWidth) : raw);
      phase.samples.push({ x: event.clientX, t: event.timeStamp });
      if (phase.samples.length > 20) phase.samples.shift();
    };

    const onUp = (event: PointerEvent) => {
      if (phase.kind === "pending" && event.pointerId === phase.pointer) {
        if (phase.base !== 0) settle(0, 0);
        else phase = { kind: "idle" };
        return;
      }
      if (phase.kind !== "dragging" || event.pointerId !== phase.pointer) return;
      const motion = tokens();
      const velocity = event.type === "pointercancel" ? 0 : releaseVelocity(phase.samples);
      const width = view.offsetWidth;
      if (event.type !== "pointercancel" && shouldDismiss({ offset, velocity, width }, motion)) {
        phase = { kind: "idle" };
        if (reduced.matches) fadeOut(() => leave.current());
        else settle(width, Math.max(velocity, 0), () => leave.current());
      } else settle(0, reduced.matches ? 0 : velocity);
    };

    // A drag is no tap: the link under the finger stays where it is.
    const onClick = (event: MouseEvent) => {
      if (!dragged) return;
      dragged = false;
      event.preventDefault();
      event.stopPropagation();
    };

    view.addEventListener("pointerdown", onDown);
    view.addEventListener("pointermove", onMove);
    view.addEventListener("pointerup", onUp);
    view.addEventListener("pointercancel", onUp);
    view.addEventListener("click", onClick, true);
    return () => {
      if (phase.kind === "settling") cancelAnimationFrame(phase.frame);
      view.removeEventListener("pointerdown", onDown);
      view.removeEventListener("pointermove", onMove);
      view.removeEventListener("pointerup", onUp);
      view.removeEventListener("pointercancel", onUp);
      view.removeEventListener("click", onClick, true);
    };
  }, []);

  return (
    <div ref={ref} data-slot="drag-to-dismiss" className="touch-pan-y touch-pinch-zoom">
      {children}
    </div>
  );
}
