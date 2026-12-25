import { afterEach, expect, it } from "bun:test";
import { clearClientState } from "@/lib/auth/client";
import { signedInCache } from "./helpers/fixtures";

/**
 * The pictures a board keeps of the screens it drew (`lib/kept-pictures.ts`) are a person's own
 * boards, held in the browser across visits: none outlives its person, at sign-out or once a
 * session has expired, whichever page the session ended on.
 */
const real = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");

afterEach(() => {
  if (real) Object.defineProperty(globalThis, "indexedDB", real);
  else Reflect.deleteProperty(globalThis, "indexedDB");
});

it("clearClientState drops every picture and every page this browser kept of the boards", async () => {
  const dropped: string[] = [];
  Object.defineProperty(globalThis, "indexedDB", {
    configurable: true,
    value: {
      deleteDatabase(name: string) {
        dropped.push(name);
        const asked: { onsuccess?: () => void } = {};
        queueMicrotask(() => asked.onsuccess?.());
        return asked;
      },
    },
  });
  await clearClientState(signedInCache());
  expect(dropped.sort()).toEqual(["boardy-pictures", "boardy-screens"]);
});
