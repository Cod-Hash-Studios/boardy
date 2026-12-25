import { expect, it } from "bun:test";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ReceivedInvitations } from "@/modules/organizations/components/received-invitations";
import { answerFetch } from "../../helpers/fetch";
import { ORGANIZATION_B, profile, sentRequest, signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();

const received = (overrides: Record<string, unknown> = {}) => ({
  id: "i-1",
  organizationId: ORGANIZATION_B,
  organizationName: "Beta",
  email: "olive@example.test",
  role: "admin",
  status: "pending",
  inviterId: "u-2",
  expiresAt: "2099-01-01T00:00:00.000Z",
  createdAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

it("lists the invitations waiting, and accepting one opens the home of the organization joined", async () => {
  const asked: string[] = [];
  answerFetch(async (input, init) => {
    const request = sentRequest(input, init);
    asked.push(`${request.method} ${request.url.pathname}`);
    if (request.url.pathname.endsWith("/list-user-invitations"))
      return Response.json([
        received(),
        // Past its expiry, which the cleanup has not marked yet: not offered.
        received({ id: "i-2", organizationName: "Gamma", expiresAt: "2001-01-01T00:00:00.000Z" }),
      ]);
    return Response.json({ invitation: received({ status: "accepted" }), member: {} });
  });
  const { router } = renderWithProviders(<ReceivedInvitations />, {
    queryClient: signedInCache(profile()),
  });

  expect(await screen.findByText("Beta")).not.toBeNull();
  expect(screen.queryByText("Gamma")).toBeNull();
  await userEvent.click(
    screen.getByRole("button", {
      name: t("organizations.received.acceptLabel", { organization: "Beta" }),
    }),
  );
  await screen.findByText(t("organizations.received.joined", { organization: "Beta" }));
  expect(asked).toContain("POST /api/auth/organization/accept-invitation");
  await waitFor(() =>
    expect(router).toContainEqual({ method: "push", href: `/fr/dashboard?org=${ORGANIZATION_B}` }),
  );
});

it("declines an invitation and leaves the page where it is", async () => {
  const sent: unknown[] = [];
  answerFetch(async (input, init) => {
    const request = sentRequest(input, init);
    if (request.url.pathname.endsWith("/list-user-invitations")) return Response.json([received()]);
    sent.push({ path: request.url.pathname, body: request.body });
    return Response.json({ invitation: received({ status: "rejected" }), member: null });
  });
  const { router } = renderWithProviders(<ReceivedInvitations />, {
    queryClient: signedInCache(profile()),
  });

  await userEvent.click(
    await screen.findByRole("button", {
      name: t("organizations.received.declineLabel", { organization: "Beta" }),
    }),
  );
  await screen.findByText(t("organizations.received.declined", { organization: "Beta" }));
  expect(sent).toEqual([
    { path: "/api/auth/organization/reject-invitation", body: { invitationId: "i-1" } },
  ]);
  expect(router).toEqual([]);
});

it("shows nothing while no invitation waits", async () => {
  let asked = false;
  answerFetch(async () => {
    asked = true;
    return Response.json([]);
  });
  const { container } = renderWithProviders(<ReceivedInvitations />, {
    queryClient: signedInCache(profile()),
  });
  await waitFor(() => expect(asked).toBe(true));
  expect(container.textContent).toBe("");
});
