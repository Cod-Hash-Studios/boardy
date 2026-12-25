import { expect, it } from "bun:test";
import { ApiRequestError } from "../src/api-client";
import { afterItsWait } from "../src/retry";

const contention = () =>
  new ApiRequestError({
    message: "The database aborted the transaction for a lock",
    code: "SERVICE_UNAVAILABLE",
    status: 503,
    retryAfterSeconds: 0,
  });

it("tries a restore or a purge the database aborted for a lock again, as its Retry-After says", async () => {
  let calls = 0;
  const answer = await afterItsWait("SERVICE_UNAVAILABLE", async () => {
    calls += 1;
    if (calls === 1) throw contention();
    return "restored";
  });
  expect([answer, calls]).toEqual(["restored", 2]);
});

it("gives up after three tries, and never tries a refusal again", async () => {
  let calls = 0;
  const aborted = afterItsWait("SERVICE_UNAVAILABLE", async () => {
    calls += 1;
    throw contention();
  });
  expect(
    await aborted.then(
      () => "done",
      (error: Error) => error.message,
    ),
  ).toBe("The database aborted the transaction for a lock");
  expect(calls).toBe(3);

  let refused = 0;
  const forbidden = afterItsWait("SERVICE_UNAVAILABLE", async () => {
    refused += 1;
    throw new ApiRequestError({ message: "No", code: "FORBIDDEN", status: 403 });
  });
  expect(
    await forbidden.then(
      () => "done",
      () => "refused",
    ),
  ).toBe("refused");
  expect(refused).toBe(1);
  // A 429 is another's to wait for: a restore past the person's writes is said at once.
  let limited = 0;
  const past = afterItsWait("SERVICE_UNAVAILABLE", async () => {
    limited += 1;
    throw new ApiRequestError({
      message: "Too many writes",
      code: "RATE_LIMITED",
      status: 429,
      retryAfterSeconds: 0,
    });
  });
  expect(await past.catch((error: ApiRequestError) => error.code)).toBe("RATE_LIMITED");
  expect(limited).toBe(1);
});

it("says at once a wait longer than a minute: what an organization places in half an hour", async () => {
  let calls = 0;
  const sent = afterItsWait("RATE_LIMITED", async () => {
    calls += 1;
    throw new ApiRequestError({
      message: "this organization sent its most for now",
      code: "RATE_LIMITED",
      status: 429,
      retryAfterSeconds: 1200,
    });
  });
  expect(await sent.catch((error: ApiRequestError) => error.code)).toBe("RATE_LIMITED");
  expect(calls).toBe(1);
});
