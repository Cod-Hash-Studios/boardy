import { expect, it } from "bun:test";
import { ApiRequestError } from "@app/data/api-client";
import { QueryObserver } from "@tanstack/react-query";
import { testQueryClient } from "./helpers/fixtures";

function settle(error: Error): Promise<{ calls: number }> {
  const queryClient = testQueryClient();
  let calls = 0;
  const observer = new QueryObserver(queryClient, {
    queryKey: ["unanswered"],
    queryFn: async () => {
      calls++;
      throw error;
    },
  });
  return new Promise((resolve) => {
    const stop = observer.subscribe((result) => {
      if (result.status !== "error") return;
      stop();
      resolve({ calls });
    });
  });
}

it("retries a failed read as the app does, without the second's wait between", async () => {
  // The app waits a second before its one retry, and a test has no network to wait for.
  const { calls } = await settle(new TypeError("Failed to fetch"));
  expect(calls).toBe(2);
  expect(testQueryClient().getDefaultOptions().queries?.retryDelay).toBe(0);
});

it("keeps the app's policy of never retrying a 4xx", async () => {
  const { calls } = await settle(
    new ApiRequestError({ message: "Forbidden", status: 403, code: "FORBIDDEN" }),
  );
  expect(calls).toBe(1);
});
