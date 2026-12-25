import { describe, expect, it } from "bun:test";
import { basename, join } from "node:path";
import { filesIn } from "@app/testing/files";
import { create } from "zustand";
import { type ClientStore, resetStores, STORES } from "@/stores/lifetime";

/**
 * Sign-out and `StoreHydration` both read `STORES` (`src/stores/lifetime.ts`).
 * A store registered by its own import would be reset only on pages that load it.
 */

const dir = join(import.meta.dir, "..", "src", "stores");

describe("the stores' one declaration", () => {
  it("lists every store the app creates", async () => {
    const declared = new Set(STORES.map(({ store }) => store));
    const files = (await filesIn("apps/web/src/stores/*.ts"))
      .map((path) => basename(path))
      .filter((file) => file !== "lifetime.ts");
    // The control: a scan that found no store would pass.
    expect(files.length).toBeGreaterThan(0);
    const missing: string[] = [];
    for (const file of files) {
      const exports = Object.entries(await import(join(dir, file)));
      const stores = exports.filter(
        ([, value]) => typeof value === "function" && "getState" in value,
      );
      expect(stores.length).toBeGreaterThan(0);
      for (const [name, store] of stores)
        if (!declared.has(store as ClientStore["store"])) missing.push(`${file}: ${name}`);
    }
    expect(missing).toEqual([]);
  });

  it("resets a session's stores when it ends, and an account's only with the account", () => {
    const store = () =>
      create<{ value: number; reset: () => void }>()((set) => ({
        value: 1,
        reset: () => set({ value: 0 }),
      }));
    const session = store();
    const account = store();
    const stores: ClientStore[] = [
      { lifetime: "session", store: session },
      { lifetime: "account", store: account },
    ];

    resetStores("session", stores);
    expect([session.getState().value, account.getState().value]).toEqual([0, 1]);
    resetStores("account", stores);
    expect(account.getState().value).toBe(0);
  });
});
