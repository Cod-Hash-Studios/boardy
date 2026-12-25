import { beforeEach, expect, it } from "bun:test";
import { setApiClient } from "@app/data/api-client";
import { aiKeys } from "@app/data/modules/ai/keys";
import { auditKeys } from "@app/data/modules/audit/keys";
import { organizationsKeys } from "@app/data/modules/organizations/keys";
import { usersKeys } from "@app/data/modules/users/keys";
import { ORGANIZATION_HEADER, problemDetails } from "@app/types";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { OrganizationScope } from "@/components/organization-scope";
import { ShownOrganizationProvider } from "@/components/shown-organization";
import { api } from "@/lib/api/client";
import { useLeaveOrganization } from "@/modules/organizations/hooks";
import { eventStream, installApi, kept } from "../helpers/api";
import { answerFetch } from "../helpers/fetch";
import {
  ORGANIZATION_A,
  ORGANIZATION_B,
  profile,
  type SentRequest,
  sentRequest,
  signedInCache,
} from "../helpers/fixtures";
import { messageOf, renderWithProviders } from "../helpers/render";

const t = messageOf();

beforeEach(() => {
  // The real browser client, since its headers are the subject.
  setApiClient(api);
});

function WriteProbe() {
  const [answer, setAnswer] = useState("");
  return (
    <>
      <button
        type="button"
        onClick={async () => {
          const { error } = await api.post("/api/v1/probe", {});
          setAnswer(error?.code ?? "saved");
        }}
      >
        Write
      </button>
      <output>{answer}</output>
    </>
  );
}

/**
 * The API: it acts in the organization a request names, to its members alone, whichever the session
 * holds. A live stream is ended once the person is removed, and refused when it reconnects.
 */
function answerAsTheApi({ held, members }: { held: string; members: Set<string> }) {
  const sent: SentRequest[] = [];
  const streams = new Map<ReadableStreamDefaultController, string>();
  const remove = (organizationId: string) => {
    members.delete(organizationId);
    for (const [controller, of] of streams) {
      if (of !== organizationId) continue;
      streams.delete(controller);
      controller.close();
    }
  };
  answerFetch(async (input, init) => {
    const request = sentRequest(input, init);
    sent.push(request);
    const { pathname } = request.url;
    if (pathname === "/api/v1/me")
      return Response.json({ data: profile({ activeOrganizationId: held }) });
    if (pathname === "/api/auth/organization/list") return Response.json([]);
    if (pathname === "/api/auth/organization/leave") {
      remove((request.body as { organizationId: string }).organizationId);
      return Response.json({ id: "m-1" });
    }
    const named = request.headers.get(ORGANIZATION_HEADER) ?? held;
    if (!members.has(named))
      return Response.json(
        problemDetails({ code: "NO_ACTIVE_ORGANIZATION", detail: "Not a member" }),
        { status: 403 },
      );
    if (pathname === "/api/v1/realtime")
      return new Response(
        new ReadableStream({ start: (controller) => void streams.set(controller, named) }),
        { headers: { "content-type": "text/event-stream" } },
      );
    return Response.json({ data: null }, { status: 201 });
  });
  return { sent, remove };
}

/** What each request of the organization named, the profile and Better Auth's aside. */
const organizationsNamed = (sent: SentRequest[]) =>
  new Set(sent.flatMap((request) => request.headers.get(ORGANIZATION_HEADER) ?? []));

// Under StrictMode an effect opens its stream twice, the first aborted: a test asks for one at least.
const streamsNaming = (sent: SentRequest[], organizationId: string) =>
  sent.filter(
    (request) =>
      request.url.pathname === "/api/v1/realtime" &&
      request.headers.get(ORGANIZATION_HEADER) === organizationId,
  );

const GONE = t("common.errors.NO_ACTIVE_ORGANIZATION");
const HOME = { method: "push", href: "/fr/dashboard" } as const;

function tab(shown: string, held: string, children?: ReactNode, address?: string) {
  const queryClient = signedInCache(profile({ activeOrganizationId: held }));
  return renderWithProviders(
    <ShownOrganizationProvider organizationId={shown}>
      <OrganizationScope />
      {children}
    </ShownOrganizationProvider>,
    { queryClient, pathname: "/fr/recents", search: address ?? `org=${shown}` },
  );
}

it("writes, reads and follows live in the organization the tab shows, another held by the session", async () => {
  // Another tab moved the session to B.
  const { sent } = answerAsTheApi({
    held: ORGANIZATION_B,
    members: new Set([ORGANIZATION_A, ORGANIZATION_B]),
  });
  const { router } = tab(ORGANIZATION_A, ORGANIZATION_B, <WriteProbe />);

  await userEvent.click(screen.getByRole("button", { name: "Write" }));

  expect(await screen.findByText("saved")).not.toBeNull();
  await waitFor(() => expect(streamsNaming(sent, ORGANIZATION_A)).not.toHaveLength(0));
  expect(organizationsNamed(sent)).toEqual(new Set([ORGANIZATION_A]));
  expect(screen.queryByText(GONE)).toBeNull();
  expect(router).toEqual([]);
});

it("stays where it is once the profile says another tab switched", async () => {
  const { sent } = answerAsTheApi({
    held: ORGANIZATION_B,
    members: new Set([ORGANIZATION_A, ORGANIZATION_B]),
  });
  const { queryClient, router } = tab(ORGANIZATION_A, ORGANIZATION_A, <WriteProbe />);
  const cachedForA = auditKeys.list(ORGANIZATION_A, { page: 1 });
  queryClient.setQueryData(cachedForA, "A's log");

  await queryClient.refetchQueries({ queryKey: usersKeys.profile() });
  await userEvent.click(screen.getByRole("button", { name: "Write" }));

  expect(await screen.findByText("saved")).not.toBeNull();
  expect(organizationsNamed(sent)).toEqual(new Set([ORGANIZATION_A]));
  expect(queryClient.getQueryState(cachedForA)?.isInvalidated).toBe(false);
  expect(router).toEqual([]);
});

it("marks what was cached for the organization left stale, and follows the one now shown", async () => {
  const { sent } = answerAsTheApi({
    held: ORGANIZATION_A,
    members: new Set([ORGANIZATION_A, ORGANIZATION_B]),
  });
  const { queryClient, rerender } = tab(ORGANIZATION_A, ORGANIZATION_A, null, "");
  const cachedForA = auditKeys.list(ORGANIZATION_A, { page: 1 });
  queryClient.setQueryData(cachedForA, "A's log");
  await waitFor(() => expect(streamsNaming(sent, ORGANIZATION_A)).not.toHaveLength(0));

  rerender(
    <ShownOrganizationProvider organizationId={ORGANIZATION_B}>
      <OrganizationScope />
    </ShownOrganizationProvider>,
  );

  await waitFor(() => expect(queryClient.getQueryState(cachedForA)?.isInvalidated).toBe(true));
  // Not read again: no screen shows A.
  expect(queryClient.getQueryData<string>(cachedForA)).toBe("A's log");
  await waitFor(() => expect(streamsNaming(sent, ORGANIZATION_B)).not.toHaveLength(0));
});

it("removed from it, says so once and goes to the home, whichever request learned it", async () => {
  const { sent, remove } = answerAsTheApi({
    held: ORGANIZATION_B,
    members: new Set([ORGANIZATION_A, ORGANIZATION_B]),
  });
  const { router } = tab(ORGANIZATION_A, ORGANIZATION_B, <WriteProbe />);
  await waitFor(() => expect(streamsNaming(sent, ORGANIZATION_A)).not.toHaveLength(0));

  remove(ORGANIZATION_A);
  await userEvent.click(screen.getByRole("button", { name: "Write" }));

  expect(await screen.findByText(GONE)).not.toBeNull();
  await waitFor(() => expect(router).toContainEqual({ method: "refresh" }));
  expect(router).toEqual([HOME, { method: "refresh" }]);
  expect(screen.getAllByText(GONE)).toHaveLength(1);
});

function Leave() {
  const leave = useLeaveOrganization();
  return (
    <button type="button" onClick={() => leave.mutate()}>
      Leave
    </button>
  );
}

it("tells nothing of the refusals leaving it from this tab causes", async () => {
  const { sent } = answerAsTheApi({
    held: ORGANIZATION_A,
    members: new Set([ORGANIZATION_A, ORGANIZATION_B]),
  });
  const { queryClient } = tab(
    ORGANIZATION_A,
    ORGANIZATION_A,
    <>
      <Leave />
      <WriteProbe />
    </>,
  );
  await waitFor(() => expect(streamsNaming(sent, ORGANIZATION_A)).not.toHaveLength(0));

  await userEvent.click(screen.getByRole("button", { name: "Leave" }));
  await waitFor(() => expect(queryClient.isMutating()).toBe(0));
  await userEvent.click(screen.getByRole("button", { name: "Write" }));

  expect(await screen.findByText("NO_ACTIVE_ORGANIZATION")).not.toBeNull();
  expect(screen.queryByText(GONE)).toBeNull();
});

it("left with no other to go to, then joined again: its loss is said", async () => {
  const members = new Set([ORGANIZATION_A]);
  answerAsTheApi({ held: ORGANIZATION_A, members });
  const first = tab(ORGANIZATION_A, ORGANIZATION_A, <Leave />);
  await userEvent.click(screen.getByRole("button", { name: "Leave" }));
  await waitFor(() => expect(first.queryClient.isMutating()).toBe(0));
  first.unmount();

  members.add(ORGANIZATION_A);
  const { remove } = answerAsTheApi({ held: ORGANIZATION_A, members });
  tab(ORGANIZATION_A, ORGANIZATION_A, <WriteProbe />);
  remove(ORGANIZATION_A);
  await userEvent.click(screen.getByRole("button", { name: "Write" }));

  expect(await screen.findByText(GONE)).not.toBeNull();
});

it("follows the organization's stream, a change it names marking that module's reads stale", async () => {
  const route = "POST /api/v1/realtime";
  const calls = installApi({
    [route]: () => ({
      stream: eventStream(
        route,
        [
          {
            type: "changed",
            changes: [{ action: "member.joined", ids: ["a-member"], boards: null }],
          },
        ],
        { open: true },
      ),
    }),
  });
  const queryClient = signedInCache(profile({ activeOrganizationId: ORGANIZATION_A }));
  const active = organizationsKeys.active(ORGANIZATION_A);
  const acceptance = aiKeys.acceptance(ORGANIZATION_A);
  queryClient.setQueryData(active, { id: ORGANIZATION_A });
  queryClient.setQueryData(acceptance, []);
  renderWithProviders(<OrganizationScope />, { queryClient });

  await waitFor(() => expect(queryClient.getQueryState(active)?.isInvalidated).toBe(true));
  expect(kept(calls).filter((call) => call.route === route)).toHaveLength(1);
  expect(queryClient.getQueryState(acceptance)?.isInvalidated).toBe(false);
});
