import { expect, it } from "bun:test";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { InvitationsTable } from "@/modules/organizations/components/invitations-table";
import type { OrganizationInvitation } from "@/modules/organizations/hooks";
import { answerFetch } from "../../helpers/fetch";
import { ORGANIZATION_A, profile, sentRequest, signedInCache } from "../../helpers/fixtures";
import { expectFocusAfterRemoval } from "../../helpers/focus";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();

function invitation(id: string, email: string) {
  return {
    id,
    organizationId: ORGANIZATION_A,
    email,
    role: "editor",
    status: "pending",
    inviterId: "u-owner",
    expiresAt: "2099-01-01T00:00:00.000Z",
    createdAt: "2026-01-01T00:00:00.000Z",
  } as unknown as OrganizationInvitation;
}

it("keeps the focus in the table once a cancelled invitation's row has left it", async () => {
  const pending = [invitation("i-1", "ana@example.test"), invitation("i-2", "bo@example.test")];
  answerFetch(async () => Response.json({ ...pending[0], status: "canceled" }));
  const { rerender } = renderWithProviders(<InvitationsTable invitations={pending} />, {
    queryClient: signedInCache(profile()),
  });

  await userEvent.click(
    within(screen.getByRole("table")).getByRole("button", {
      name: t("common.table.actionsFor", { name: "ana@example.test" }),
    }),
  );
  await userEvent.click(
    await screen.findByRole("menuitem", { name: t("organizations.invitations.cancel") }),
  );
  await screen.findByText(t("organizations.invitations.cancelled"));
  // The focused button leaves with its row.
  rerender(<InvitationsTable invitations={pending.slice(1)} />);

  const region = await expectFocusAfterRemoval();
  expect(region.contains(screen.getByRole("table"))).toBe(true);
});

it("sends an invitation again from its row's menu, naming its organization, its address and its role", async () => {
  const sent: unknown[] = [];
  answerFetch(async (input, init) => {
    sent.push(sentRequest(input, init).body);
    return Response.json(invitation("i-1", "ana@example.test"));
  });
  renderWithProviders(<InvitationsTable invitations={[invitation("i-1", "ana@example.test")]} />, {
    queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })),
    shown: ORGANIZATION_A,
  });

  await userEvent.click(
    within(screen.getByRole("table")).getByRole("button", {
      name: t("common.table.actionsFor", { name: "ana@example.test" }),
    }),
  );
  await userEvent.click(
    await screen.findByRole("menuitem", { name: t("organizations.invitations.resend") }),
  );
  await screen.findByText(t("organizations.invitations.resent", { email: "ana@example.test" }));
  expect(sent).toEqual([
    { organizationId: ORGANIZATION_A, email: "ana@example.test", role: "editor", resend: true },
  ]);
});
