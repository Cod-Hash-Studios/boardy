import { afterEach, describe, expect, it } from "bun:test";
import { act, render, waitFor } from "@testing-library/react";
import { StoreHydration } from "@/components/store-hydration";
import { useListPreferences } from "@/stores/list-preferences";

/** Otherwise this tab would keep its old state and write it back on its next change. */
describe("StoreHydration", () => {
  afterEach(() => {
    localStorage.clear();
    useListPreferences.getState().reset();
  });

  it("rehydrates a persisted store another tab wrote", async () => {
    render(<StoreHydration />);
    const written = JSON.stringify({ state: { compact: true }, version: 0 });
    localStorage.setItem("list-preferences", written);
    act(() => {
      window.dispatchEvent(
        new StorageEvent("storage", { key: "list-preferences", newValue: written }),
      );
    });
    await waitFor(() => expect(useListPreferences.getState().compact).toBe(true));
  });
});
