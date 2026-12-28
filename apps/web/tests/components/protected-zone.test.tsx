import { afterEach, expect, it } from "bun:test";
import { setApiClient } from "@app/data/api-client";
import { usersKeys } from "@app/data/modules/users/keys";
import { problemDetails, SESSION_REFRESH_HEADER } from "@app/types";
import { waitFor } from "@testing-library/react";
import { ProtectedZone } from "@/components/protected-zone";
import {
  api,
  notifyUnauthorized,
  registerUnauthorizedHandler,
  suspendUnauthorized,
  unauthorizedHandled,
} from "@/lib/api/client";
import { changeEmail } from "@/lib/auth/client";
import { useListPreferences } from "@/stores/list-preferences";
import { answerFetch } from "../helpers/fetch";
import {
  ORGANIZATION_A,
  profile,
  type SentRequest,
  sentRequest,
  signedInCache,
} from "../helpers/fixtures";
import { renderWithProviders } from "../helpers/render";

afterEach(() => {
  useListPreferences.getState().reset();
  window.history.replaceState(null, "", "/");
});

it("wipes what the browser holds and sends the person to login when the session is gone", async () => {
  setApiClient(api);
  answerFetch(async (input) =>
    new URL(String(input), "http://localhost:3000").pathname === "/api/auth/get-session"
      ? Response.json(null)
      : Response.json(problemDetails({ code: "UNAUTHORIZED", detail: "Unauthorized" }), {
          status: 401,
        }),
  );
  window.history.replaceState(null, "", "/admin/users?page=2");
  useListPreferences.getState().setCompact(true);
  const queryClient = signedInCache(profile());
  const { router } = renderWithProviders(<ProtectedZone />, { queryClient });

  await api.get("/api/v1/audit", undefined, { organization: ORGANIZATION_A });

  await waitFor(() => expect(router).toHaveLength(1));
  const [call] = router;
  expect(call?.method).toBe("replace");
  const target = new URL(call?.href ?? "", "http://localhost:3000");
  expect(target.pathname).toBe("/login");
  expect(target.searchParams.get("next")).toBe("/admin/users?page=2");

  await waitFor(() => expect(queryClient.getQueryData(usersKeys.profile())).toBeUndefined());
  expect(useListPreferences.getState().compact).toBe(false);
});

it("keeps the person signed in when the API answers 401 while the browser holds a live session", async () => {
  // A stale cookie, or another local instance's on the same host, gets a 401 while the session lives.
  setApiClient(api);
  const sent: string[] = [];
  answerFetch(async (input) => {
    const path = new URL(String(input), "http://localhost:3000").pathname;
    sent.push(path);
    return path === "/api/auth/get-session"
      ? Response.json({ session: {}, user: {} })
      : Response.json(
          { status: "fail", message: "Unauthorized", code: "UNAUTHORIZED" },
          { status: 401 },
        );
  });
  const queryClient = signedInCache(profile());
  const { router } = renderWithProviders(<ProtectedZone />, { queryClient });
  await waitFor(() => expect(sent).toEqual(["/api/auth/get-session"]));
  await api.get("/api/v1/audit", undefined, { organization: ORGANIZATION_A });

  await unauthorizedHandled();
  expect(sent).toEqual(["/api/auth/get-session", "/api/v1/audit", "/api/auth/get-session"]);
  expect(router).toHaveLength(0);
  expect(queryClient.getQueryData(usersKeys.profile())).toBeDefined();
});

it("keeps the person signed in when Better Auth answers 401 because its database failed", async () => {
  // Better Auth's plugin routes turn a failed lookup into a 401. Its session read answers 500 for the same fault.
  const sent: string[] = [];
  answerFetch(async (input) => {
    const path = new URL(String(input), "http://localhost:3000").pathname;
    sent.push(path);
    if (path !== "/api/auth/get-session") {
      return Response.json({ code: "UNAUTHORIZED", message: "Unauthorized" }, { status: 401 });
    }
    return sent.length === 1
      ? Response.json({ session: {}, user: {} })
      : Response.json(
          { code: "FAILED_TO_GET_SESSION", message: "Failed to get session" },
          { status: 500 },
        );
  });
  const queryClient = signedInCache(profile());
  const { router } = renderWithProviders(<ProtectedZone />, { queryClient });
  await waitFor(() => expect(sent).toEqual(["/api/auth/get-session"]));
  await changeEmail({ newEmail: "new@example.com", callbackURL: "/account" });

  await unauthorizedHandled();
  expect(sent).toEqual([
    "/api/auth/get-session",
    "/api/auth/change-email",
    "/api/auth/get-session",
  ]);
  expect(router).toHaveLength(0);
  expect(queryClient.getQueryData(usersKeys.profile())).toBeDefined();
});

it("sends the person to login when Better Auth answers 401 and the session is gone", async () => {
  answerFetch(async (input) =>
    new URL(String(input), "http://localhost:3000").pathname === "/api/auth/get-session"
      ? Response.json(null)
      : Response.json({ code: "UNAUTHORIZED", message: "Unauthorized" }, { status: 401 }),
  );
  window.history.replaceState(null, "", "/account");
  const queryClient = signedInCache(profile());
  const { router } = renderWithProviders(<ProtectedZone />, { queryClient });

  await changeEmail({ newEmail: "new@example.com", callbackURL: "/account" });

  await waitFor(() => expect(router).toHaveLength(1));
  const target = new URL(router[0]?.href ?? "", "http://localhost:3000");
  expect(target.pathname).toBe("/login");
  expect(target.searchParams.get("next")).toBe("/account");
});

it("reads the session from the browser once per page load, where a renewed cookie can land", async () => {
  // The server's reads leave the rolling refresh to the browser, so this request carries it.
  const sent: SentRequest[] = [];
  answerFetch(async (input, init) => {
    sent.push(sentRequest(input, init));
    return Response.json({ session: {}, user: {} });
  });
  const { rerender } = renderWithProviders(<ProtectedZone />, {
    queryClient: signedInCache(profile()),
  });
  await waitFor(() => expect(sent).toHaveLength(1));
  rerender(<ProtectedZone />);

  expect(sent.map((request) => [request.method, request.url.pathname])).toEqual([
    ["GET", "/api/auth/get-session"],
  ]);
  expect(sent[0]?.headers.has(SESSION_REFRESH_HEADER)).toBe(false);
});

it("holds the handler back while an act suspends it, and never brings back one replaced meanwhile", async () => {
  const ran: string[] = [];
  const unregisterFirst = registerUnauthorizedHandler(() => void ran.push("first"));
  // The sign-out suspends the handler, and the zone remounts before it fails.
  const resume = suspendUnauthorized();
  notifyUnauthorized();
  expect(ran).toEqual([]);
  unregisterFirst();
  const unregisterSecond = registerUnauthorizedHandler(() => void ran.push("second"));
  notifyUnauthorized();
  resume();
  notifyUnauthorized();
  await unauthorizedHandled();
  expect(ran).toEqual(["second", "second"]);
  unregisterFirst();
  notifyUnauthorized();
  expect(ran).toEqual(["second", "second", "second"]);
  unregisterSecond();
  notifyUnauthorized();
  expect(ran).toHaveLength(3);
});
