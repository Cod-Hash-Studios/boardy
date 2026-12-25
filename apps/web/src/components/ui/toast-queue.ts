/**
 * The toasts' queue (`ui/toast.tsx`'s API, `ui/toaster.tsx`'s drawing): the
 * toasts asked before the toaster loaded wait here, and whether one was
 * asked at all, which mounts it.
 */
import type * as React from "react";

/** How long a confirmation stays, paused while it is under the pointer or holds the focus. */
export const TOAST_TIMEOUT_MS = 5000;

export type Kind = "success" | "info" | "warning" | "error";
type Entry = {
  id: string;
  title: React.ReactNode;
  description?: React.ReactNode;
  type: Kind;
  timeout?: number;
  /** The toast's one action, Base UI's `actionProps`: its label as children, its click. */
  actionProps?: { children: React.ReactNode; onClick: () => void };
};
/** What the toaster's queue takes: Base UI's manager, once `ui/toaster.tsx` loaded. */
type Queue = { add: (entry: Entry) => string; close: (id?: string) => void };

let queue: Queue | null = null;
let waiting: Entry[] = [];
let asked = false;
const listeners = new Set<() => void>();
let count = 0;

export function enqueue(entry: Omit<Entry, "id"> & { id?: string }): string {
  const id = entry.id ?? `toast-${++count}`;
  const full = { ...entry, id };
  if (queue) return queue.add(full);
  waiting = [...waiting.filter((one) => one.id !== id), full];
  if (!asked) {
    asked = true;
    for (const listener of listeners) listener();
  }
  return id;
}

/**
 * Hands the toaster's queue the toasts asked before it loaded, and every one
 * after; the cleanup detaches it (a test's unmount, a fast refresh).
 */
export function attachToaster(manager: Queue): () => void {
  queue = manager;
  for (const entry of waiting) manager.add(entry);
  waiting = [];
  return () => {
    if (queue === manager) queue = null;
  };
}

/** Takes down one toast by its id, or every toast, those still waiting included. */
export function dismiss(id?: string): void {
  waiting = id ? waiting.filter((entry) => entry.id !== id) : [];
  queue?.close(id);
}

export const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const wanted = () => asked;
export const never = () => false;
