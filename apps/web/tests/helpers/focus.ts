import { expect } from "bun:test";
import { waitFor } from "@testing-library/react";

/** Waits for the focus to land on the element `useRemovalFocus()` marks, and returns it. */
export async function expectFocusAfterRemoval(): Promise<HTMLElement> {
  await waitFor(() =>
    expect(document.activeElement?.hasAttribute("data-removal-focus") ?? false).toBe(true),
  );
  return document.activeElement as HTMLElement;
}
