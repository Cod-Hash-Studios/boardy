import { expect, it, spyOn } from "bun:test";
import { api } from "@app/data/api-client";
import { installApi, success } from "./helpers/api";
import { profile } from "./helpers/fixtures";
import { undoTest } from "./setup";

/** One test installs, undoes as `tests/setup.ts` does, and checks, so it holds in any file order. */
it("what a test installs, a spy and an API stand-in, is gone once the preload undoes it", async () => {
  spyOn(console, "warn").mockImplementation(() => {});
  const answered = success(profile());
  installApi({ "GET /api/v1/me": () => ({ data: answered }) });
  expect(await api.get("/api/v1/me")).toEqual({ data: answered, error: null });

  undoTest();
  expect("mock" in console.warn).toBe(false);
  expect(() => api.get("/api/v1/me")).toThrow("Unanswered API call in a test: GET /api/v1/me");
});

it("a fetch no test answered fails with its URL instead of reaching the network", async () => {
  // Better Auth resolves URLs against happy-dom's origin, where `bun dev` listens.
  await expect(fetch("http://localhost:3000/api/auth/get-session")).rejects.toThrow(
    "Unanswered fetch in a test: GET http://localhost:3000/api/auth/get-session",
  );
});
