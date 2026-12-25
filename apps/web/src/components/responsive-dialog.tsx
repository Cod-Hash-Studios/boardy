"use client";

import dynamic from "next/dynamic";
import { type ReactNode, useCallback, useRef, useState } from "react";
import { DiscardInline } from "@/components/discard-inline";
import { UnsavedScope } from "@/components/unsaved-changes";

const PhoneSheet = dynamic(() => import("./responsive-surfaces").then((m) => m.PhoneSheet), {
  ssr: false,
});
const ComputerDialog = dynamic(
  () => import("./responsive-surfaces").then((m) => m.ComputerDialog),
  { ssr: false },
);

import { useIsPhone } from "@/hooks/use-is-phone";

/** What a person types into: a form of one of these closes without asking. */
const TEXT_FIELDS =
  "input:not([type=hidden]):not([type=radio]):not([type=checkbox]):not([type=file]), textarea, [role=combobox]";

/**
 * A short task over the page — a form, a choice — as a dialog on a computer
 * and a sheet from the bottom on a phone, which a finger drags down, where a
 * centred dialog leaves no room for the keyboard (`BottomSheet`). Both hold
 * the focus inside and give it back, once closed, to what held it when it
 * opened, while that is still on the page.
 *
 * A form inside that renders `UnsavedChanges` makes closing it — its close
 * button, Escape, a click outside — ask before what was typed is lost, inside
 * the same dialog (`DiscardInline`): never a second dialog over the first. A
 * form of one field closes without asking, what it held being one retype
 * away. The caller's own `onOpenChange(false)` after a save closes it at once.
 */
export function ResponsiveDialog({
  open,
  onOpenChange,
  title,
  description,
  wide = false,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  /** On a computer, a wider window, for a row of fields; a phone's sheet takes the width anyway. */
  wide?: boolean;
  children: ReactNode;
}) {
  // At each opening, read what held the focus before the content takes it, and keep the layout it
  // opened in: a dialog opened from a menu entry has no trigger of its own to return to, and the
  // primitive would give the focus to what replaced the menu. Held in state, set during render,
  // so both hold before the content mounts.
  const live = useIsPhone();
  const [opening, setOpening] = useState<{
    open: boolean;
    opener: HTMLElement | null;
    phone: boolean;
  }>({ open: false, opener: null, phone: live });
  if (open !== opening.open)
    setOpening({
      open,
      opener:
        open && typeof document !== "undefined"
          ? (document.activeElement as HTMLElement | null)
          : opening.opener,
      phone: live,
    });
  const returnFocus = () => (opening.opener?.isConnected ? opening.opener : true);
  const phone = open ? opening.phone : live;

  const dirty = useRef(false);
  const report = useCallback((value: boolean) => {
    dirty.current = value;
  }, []);
  const [asking, setAsking] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const discard = () => {
    setAsking(false);
    dirty.current = false;
    onOpenChange(false);
  };
  const changeOpen = (next: boolean) => {
    if (next || !dirty.current) return onOpenChange(next);
    // Escape or a click outside while it asks: back to the form, the default answer.
    if (asking) return setAsking(false);
    const fields = body.current?.querySelectorAll(TEXT_FIELDS).length ?? 0;
    if (fields <= 1) discard();
    else setAsking(true);
  };

  const content = (
    <UnsavedScope value={report}>
      <div ref={body} className="contents">
        {children}
      </div>
      {asking ? <DiscardInline onKeep={() => setAsking(false)} onDiscard={discard} /> : null}
    </UnsavedScope>
  );

  // Loaded as it first opens, and kept mounted after for its exit: a page
  // pays for a dialog, or a phone's sheet, only once someone opens one.
  const [opened, setOpened] = useState(open);
  if (open && !opened) setOpened(true);
  if (!opened) return null;
  const Surface = phone ? PhoneSheet : ComputerDialog;
  return (
    <Surface
      open={open}
      onOpenChange={changeOpen}
      title={title}
      description={description}
      finalFocus={returnFocus}
      wide={wide}
    >
      {content}
    </Surface>
  );
}
