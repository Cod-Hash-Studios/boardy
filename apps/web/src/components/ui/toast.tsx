"use client";

import type * as React from "react";
import { useSyncExternalStore } from "react";
import { loadable } from "@/lib/loadable";
import {
  dismiss,
  enqueue,
  type Kind,
  never,
  subscribe,
  TOAST_TIMEOUT_MS,
  wanted,
} from "./toast-queue";

/** One action that takes the toast down once pressed, such as « Annuler » after a removal. */
export type ToastAction = { label: React.ReactNode; onClick: () => void };

type Options = {
  id?: string;
  description?: React.ReactNode;
  action?: ToastAction;
  /**
   * Stays until its caller takes it down by its id, never on a timer: a sentence someone back from
   * away must have time to read, such as the board's changes set aside.
   */
  lasting?: true;
};
let actions = 0;
const show =
  (type: Exclude<Kind, "error">) =>
  (title: React.ReactNode, { action, lasting, ...options }: Options = {}) => {
    const id = options.id ?? (action ? `toast-action-${++actions}` : undefined);
    return enqueue({
      ...options,
      id,
      title,
      type,
      timeout: lasting ? 0 : TOAST_TIMEOUT_MS,
      ...(action
        ? {
            actionProps: {
              children: action.label,
              onClick: () => {
                action.onClick();
                if (id) dismiss(id);
              },
            },
          }
        : {}),
    });
  };

/**
 * The app's toast: a confirmation that leaves on its own after
 * `TOAST_TIMEOUT_MS` (or, `lasting`, when its caller takes it down by its id), paused while it is under the pointer or holds the
 * focus, and never an `error`. A toast leaves before a screen reader has
 * read the queue or a person has looked up from what they were doing (WCAG
 * 2.2.1, 3.3.1), so a failure is placed where it applies — a field, the
 * form's top, the page's banner — by `useOutcome()` and `useFailure()`
 * (`hooks/use-outcome.ts`). The import registry refuses `sonner`, which this
 * replaces: its injected stylesheet carries no nonce. This module holds the
 * queue alone, no primitive: the toaster, Base UI's, loads on the first toast.
 */
const toast = {
  success: show("success"),
  info: show("info"),
  warning: show("warning"),
  /** Takes down one toast by its id, or every toast, those still waiting included. */
  dismiss,
};

/**
 * A failure whose place is gone: a form's write that answered once the person
 * had left its page, which the guard let go because the change was being
 * saved (`hooks/use-outcome.ts`). The one error a toast says, and it stays until
 * it is dismissed (`timeout: 0`): unsaid, the person would believe the change
 * saved, or create it twice. Read politely, as every toast is: Base UI's high
 * priority hides the toast itself from a screen reader while its dismiss
 * button stays in the tab order (axe's `aria-hidden-focus`).
 */
function toastLeftFailure(message: string) {
  return enqueue({ title: message, type: "error", timeout: 0 });
}

// Offline, its first load fails without taking the page down: the toasts wait, shown once back.
const LazyToaster = loadable(() => import("./toaster").then((module) => module.Toaster));

/**
 * Where the root layout mounts the toaster: nothing until a toast is asked,
 * then Base UI's toaster, loaded once, which shows the toasts asked before it
 * arrived. A page that shows no toast never loads it.
 */
export function ToastHost() {
  const show = useSyncExternalStore(subscribe, wanted, never);
  return show ? <LazyToaster /> : null;
}

export { toast, toastLeftFailure };
