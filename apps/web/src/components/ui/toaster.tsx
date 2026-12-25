"use client";

import { Toast as ToastPrimitive } from "@base-ui/react/toast";
import { CircleAlertIcon, CircleCheckIcon, InfoIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import * as React from "react";
import { buttonVariants } from "@/components/ui/button";
import { useIsPhone } from "@/hooks/use-is-phone";
import { cn } from "@/lib/utils";
import { attachToaster, TOAST_TIMEOUT_MS } from "./toast-queue";

/** The queue the toaster draws, fed by `ui/toast.tsx` once this module loaded. */
const manager = ToastPrimitive.createToastManager();

const ICONS = {
  success: <CircleCheckIcon className="text-success-text" />,
  info: <InfoIcon className="text-info-text" />,
  warning: <TriangleAlertIcon className="text-warning-text" />,
  error: <CircleAlertIcon className="text-destructive-text" />,
} as const;

/** The primitive's dialog attributes, taken off the group a toast is drawn as. */
const NOT_A_DIALOG = { "aria-modal": undefined, "aria-labelledby": undefined };

/** Each toast of the queue, newest nearest its edge. */
function ToastList() {
  const { toasts } = ToastPrimitive.useToastManager();
  const t = useTranslations("common.ui");
  const phone = useIsPhone();
  return toasts.map((entry) => (
    <ToastPrimitive.Root
      key={entry.id}
      toast={entry}
      // Swiped toward its edge: right or up on a computer, down on a phone.
      swipeDirection={phone ? "down" : ["right", "up"]}
      // A group, not the primitive's non-modal dialog named by its title:
      // Base UI says the toast in a live region of its own, and a dialog per
      // toast stood in every query for a dialog or a label on the page.
      role="group"
      {...NOT_A_DIALOG}
      data-slot="toast"
      className="pointer-events-auto flex w-full items-start gap-3 rounded-surface overlay-surface p-3 outline-none select-none toast-motion focus-visible:focus-ring focus-visible:ring-ring"
    >
      <ToastPrimitive.Content className="flex min-w-0 flex-1 items-start gap-3">
        <span
          aria-hidden="true"
          className="flex h-5 shrink-0 items-center [&_svg]:size-4"
          data-slot="toast-icon"
        >
          {ICONS[entry.type as keyof typeof ICONS] ?? null}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <ToastPrimitive.Title className="type-body text-pretty" />
          <ToastPrimitive.Description className="type-caption text-muted-foreground empty:hidden" />
        </div>
      </ToastPrimitive.Content>
      {/* Drawn only when the toast carries an action (`actionProps`). */}
      <ToastPrimitive.Action
        className={cn(buttonVariants({ variant: "outline", size: "xs" }), "-my-1 shrink-0")}
      />
      {/* A button of ours, not the primitive's close, which hides itself from
          a screen reader until the stack is expanded while staying in the tab
          order (axe's `aria-hidden-focus`). */}
      <button
        type="button"
        aria-label={t("dismiss")}
        onClick={() => manager.close(entry.id)}
        className={cn(buttonVariants({ variant: "ghost", size: "icon-xs" }), "-my-1 -mr-1")}
      >
        <XIcon />
      </button>
    </ToastPrimitive.Root>
  ));
}

/**
 * The toasts' region and its toasts, Base UI's, loaded on the first toast
 * (`ToastHost`, `ui/toast.tsx`) rather than with every page. Where toasts
 * show, three at most: never over the app shell's sticky
 * header, nor under a phone's home indicator. On a computer at the top
 * right below the header, each entering from above; on a phone at the
 * bottom, within thumb's reach, entering from below (`toast-viewport`,
 * `globals.css`). F6 reaches the region, which its name says.
 */
function Toaster({ children }: { children?: React.ReactNode }) {
  const t = useTranslations("common.ui");
  // The queue's toasts, those asked before this module loaded first.
  React.useEffect(() => attachToaster(manager), []);
  return (
    <ToastPrimitive.Provider toastManager={manager} limit={3} timeout={TOAST_TIMEOUT_MS}>
      <ToastPrimitive.Portal>
        <ToastPrimitive.Viewport aria-label={t("notifications")} className="toast-viewport">
          <ToastList />
        </ToastPrimitive.Viewport>
      </ToastPrimitive.Portal>
      {children}
    </ToastPrimitive.Provider>
  );
}

/** The toasts the toaster holds, each with its own timeout: read inside `Toaster`'s children. */
function useQueuedToasts() {
  return ToastPrimitive.useToastManager().toasts;
}

export { Toaster, useQueuedToasts };
