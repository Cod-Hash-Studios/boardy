"use client";

import { useEffect, useState } from "react";

/**
 * For search boxes that drive a query. `useDeferredValue` defers the render, not the network,
 * so every keystroke would still send a request.
 */
export function useDebouncedValue<T>(value: T, delayMs = 300): T {
  const [settled, setSettled] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);

  return settled;
}
