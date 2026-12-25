"use client";

import dynamic from "next/dynamic";
import {
  cloneElement,
  type MouseEvent,
  type ReactElement,
  type RefObject,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { REMOVAL_REGION } from "@/hooks/use-removal-focus";

/** The question itself, Base UI's alert dialog, loaded as it is first asked. */
const ConfirmDialog = dynamic(() => import("./confirm-dialog").then((m) => m.ConfirmDialog), {
  ssr: false,
});

/**
 * A destructive or privilege-granting action behind a confirmation dialog:
 * deleting a row or an account, leaving an organization, removing a member,
 * banning an account, granting platform admin.
 *
 * The trigger is passed in rather than built here, so each caller keeps its own
 * label, variant and per-row accessible name. `destructive` gives the confirm
 * button the destructive style, for an action that takes something away.
 *
 * Closing gives the focus back to the trigger, as the primitive does, while the
 * trigger is still on the page. When the action removed the trigger's row
 * before the dialog finished closing — an optimistic delete — it gives it to
 * the region the trigger sat in, read when the dialog opened: the element a
 * list marks with `useRemovalFocus()`, which also catches a row that leaves
 * later.
 *
 * Opened by another control — an entry of a row's menu, which leaves with its menu
 * — it takes `open`, `onOpenChange` and the `anchor` the focus goes back to,
 * the menu's button, in place of its `trigger`.
 *
 * The dialog is loaded as it is first opened: a list of rows each with its
 * delete does not load Base UI's alert dialog until one is asked.
 */
export function ConfirmAction({
  title,
  description,
  confirmLabel,
  onConfirm,
  destructive = false,
  ...opening
}: (
  | { trigger: ReactElement<{ onClick?: (event: MouseEvent) => void }> }
  | {
      open: boolean;
      onOpenChange: (open: boolean) => void;
      anchor: RefObject<HTMLElement | null>;
    }
) & {
  title: string;
  description?: string;
  confirmLabel: string;
  onConfirm: () => void;
  destructive?: boolean;
}) {
  const triggerRef = useRef<HTMLElement | null>(null);
  const regionRef = useRef<HTMLElement | null>(null);
  const controlled = "anchor" in opening ? opening : null;
  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlled ? controlled.open : ownOpen;
  const setOpen = (next: boolean) =>
    controlled ? controlled.onOpenChange(next) : setOwnOpen(next);
  const returnTo = controlled?.anchor ?? triggerRef;
  const readRegion = () => {
    regionRef.current = returnTo.current?.closest(`[${REMOVAL_REGION}]`) ?? null;
  };
  // Read as it opens, from the trigger or the anchor of that moment.
  // biome-ignore lint/correctness/useExhaustiveDependencies: read as it opens, once.
  useLayoutEffect(() => {
    if (open) readRegion();
  }, [open]);
  const [asked, setAsked] = useState(open);
  if (open && !asked) setAsked(true);

  const trigger =
    "trigger" in opening
      ? cloneElement(opening.trigger, {
          ref: triggerRef,
          "aria-haspopup": "dialog",
          "aria-expanded": open,
          onClick: (event: MouseEvent) => {
            opening.trigger.props.onClick?.(event);
            setOpen(true);
          },
        } as Record<string, unknown>)
      : null;

  return (
    <>
      {trigger}
      {asked ? (
        <ConfirmDialog
          open={open}
          onOpenChange={setOpen}
          title={title}
          description={description}
          confirmLabel={confirmLabel}
          onConfirm={onConfirm}
          destructive={destructive}
          finalFocus={() => {
            // The trigger or the anchor, focused here while it stands; or, its
            // row removed, the list that held it: handed to the primitive, a
            // container that is not tabbable would have its first control
            // focused instead.
            const back = returnTo.current?.isConnected ? returnTo.current : regionRef.current;
            if (!back) return true;
            back.focus();
            return false;
          }}
        />
      ) : null}
    </>
  );
}
