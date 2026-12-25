"use client";

import { useEffect, useEffectEvent, useRef } from "react";

/** The colours thrown: the product's own, read from its tokens as the burst starts. */
const COLOURS = [
  "--color-project-orange",
  "--color-project-green",
  "--color-project-violet",
  "--color-project-blue",
  "--ring",
  "--warning",
];
const PIECES = 220;
/** Pixels a second, squared: what pulls a piece down. */
const GRAVITY = 1400;
/** How long the last pieces take to fade, in milliseconds. */
const FADE_MS = 700;

interface Piece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  turn: number;
  spin: number;
  colour: string;
}

/**
 * A burst of paper over the whole window: thrown up from the two lower corners, it flutters down
 * and fades, `duration` milliseconds in all, then says it is over. Drawn on one canvas, by
 * transform alone. For who asked for less motion nothing is thrown: the moment keeps its length,
 * and what stands under it says the rest.
 */
export function Confetti({ duration, onDone }: { duration: number; onDone: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const done = useEffectEvent(onDone);
  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!element || !context) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const ratio = window.devicePixelRatio || 1;
    const fit = () => {
      element.width = window.innerWidth * ratio;
      element.height = window.innerHeight * ratio;
    };
    fit();
    window.addEventListener("resize", fit);
    const tokens = getComputedStyle(document.documentElement);
    const colours = COLOURS.map((token) => tokens.getPropertyValue(token).trim()).filter(Boolean);
    const between = (least: number, most: number) => least + Math.random() * (most - least);
    const pieces: Piece[] = still
      ? []
      : Array.from({ length: PIECES }, (_, at) => {
          const left = at % 2 === 0;
          // Up and toward the middle, from the corner it leaves.
          const angle = between(-Math.PI * 0.42, -Math.PI * 0.12);
          const speed = between(900, 1900);
          return {
            x: left ? 0 : window.innerWidth,
            y: window.innerHeight,
            vx: Math.cos(angle) * speed * (left ? 1 : -1),
            vy: Math.sin(angle) * speed,
            w: between(6, 12),
            h: between(8, 16),
            turn: between(0, Math.PI * 2),
            spin: between(-9, 9),
            colour: colours[at % colours.length] ?? "currentColor",
          };
        });
    const started = performance.now();
    let last = started;
    let frame = 0;
    const draw = (now: number) => {
      const elapsed = now - started;
      const step = Math.min(32, now - last) / 1000;
      last = now;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, window.innerWidth, window.innerHeight);
      context.globalAlpha = Math.min(1, Math.max(0, (duration - elapsed) / FADE_MS));
      for (const piece of pieces) {
        piece.vy += GRAVITY * step;
        // The air: a piece slows sideways, and never falls faster than paper does.
        piece.vx *= 1 - 1.2 * step;
        piece.vy = Math.min(piece.vy, 520);
        piece.x += piece.vx * step;
        piece.y += piece.vy * step;
        piece.turn += piece.spin * step;
        context.save();
        context.translate(piece.x, piece.y);
        context.rotate(piece.turn);
        // Seen edge on as it turns over: its flutter.
        context.scale(1, Math.cos(piece.turn * 1.7));
        context.fillStyle = piece.colour;
        context.fillRect(-piece.w / 2, -piece.h / 2, piece.w, piece.h);
        context.restore();
      }
      if (elapsed < duration) frame = requestAnimationFrame(draw);
      else done();
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", fit);
    };
  }, [duration]);
  return (
    <canvas ref={canvas} aria-hidden className="pointer-events-none fixed inset-0 z-50 size-full" />
  );
}
