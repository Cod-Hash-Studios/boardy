import type * as React from "react";

/** A Base UI event, which a handler of ours can stop before the primitive's own runs. */
type PrimitiveEvent = React.SyntheticEvent & { preventBaseUIHandler?: () => void };

/** Cancels what would activate an unavailable control: its click, its press, Enter and Space. */
function refuse(event: PrimitiveEvent): void {
  event.preventDefault();
  event.preventBaseUIHandler?.();
}
function refuseActivationKey(event: React.KeyboardEvent & PrimitiveEvent): void {
  if (event.key === "Enter" || event.key === " ") refuse(event);
}

/**
 * What a control spreads to be unavailable without the browser's `disabled`:
 * Chromium moves the focus to `<body>` the moment a focused control turns
 * disabled, so a keyboard user who pressed "Save" or ticked a box would be
 * thrown back to the top of the page. The control stays focusable, says it is
 * unavailable with `aria-disabled`, and cancels its click, its pointer press
 * and its activation keys; `preventDefault` also stops a form's submission,
 * and `preventBaseUIHandler` the Base UI primitive's own handler, which runs
 * after ours. A primitive that offers it keeps its focus by itself instead:
 * `Button`'s `focusableWhenDisabled`, a check's or a radio's `readOnly`. This
 * one is the `Toggle`'s, whose primitive is natively disabled.
 */
export function unavailableProps<T extends Element>(
  unavailable: boolean,
  handlers: {
    onClick?: React.MouseEventHandler<T>;
    onPointerDown?: React.PointerEventHandler<T>;
    onKeyDown?: React.KeyboardEventHandler<T>;
  },
) {
  return {
    "aria-disabled": unavailable || undefined,
    onClick: unavailable ? refuse : handlers.onClick,
    onPointerDown: unavailable ? refuse : handlers.onPointerDown,
    onKeyDown: unavailable ? refuseActivationKey : handlers.onKeyDown,
  };
}
