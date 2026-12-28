"use client";

import { type ReactNode, useEffect, useState } from "react";
import { readWish } from "../lib/wish";

/**
 * What stands over the sign-in: the page's own title, or, for who wrote on the landing first
 * (STA-24), their words and why an address is asked.
 */
export function KeptWords({ title, keptTitle }: { title: ReactNode; keptTitle: ReactNode }) {
  const [words, setWords] = useState<string | null>(null);
  // This browser's alone: the server draws the page without them.
  useEffect(() => setWords(readWish()?.words ?? null), []);
  if (!words) return title;
  return (
    <>
      <p className="sign-in-said line-clamp-2">{words}</p>
      {keptTitle}
    </>
  );
}
