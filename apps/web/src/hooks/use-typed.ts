"use client";

import { type KeyboardEvent, useRef, useState } from "react";

/**
 * Words written as their field is left or on Enter, with ⌘ or Ctrl where a line may break; Escape
 * puts them back. What was typed stays until it is written: a refusal takes nothing from anyone.
 */
export function useTyped(value: string, onCommit: (text: string) => Promise<boolean>) {
  const [typed, setTyped] = useState<string | null>(null);
  /** On its way: asked for by Enter, then again as the field is left, it is written once. */
  const leaving = useRef<string | null>(null);
  const commit = async () => {
    const text = typed?.trim() ?? null;
    if (text !== null && text === leaving.current) return setTyped(text);
    if (text !== null && text !== (leaving.current ?? value.trim())) {
      leaving.current = text;
      const isWritten = await onCommit(text);
      if (leaving.current === text) leaving.current = null;
      if (!isWritten) return;
    }
    // Typed again meanwhile, it is not written yet.
    setTyped((now) => (now === typed || now === text ? null : now));
  };
  return {
    value: typed ?? value,
    onChange: (event: { target: { value: string } }) => setTyped(event.target.value),
    onBlur: () => void commit(),
    onKeyDown: (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const breaks = event.currentTarget instanceof HTMLTextAreaElement;
      const whole = !breaks || event.metaKey || event.ctrlKey;
      if (event.key === "Enter" && whole && !event.nativeEvent.isComposing) void commit();
      if (event.key === "Escape") setTyped(null);
    },
  };
}
