import { expect, it } from "bun:test";
import { problemDetails } from "@app/types";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { InvitationContent } from "@/modules/organizations/components/invitation-content";
import { answerFetch } from "../../helpers/fetch";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const ID = "0b0c8f8e-3a9d-4c1e-9f2a-6d1e2b3c4d5e";

it("says a missing or expired invitation cannot be used", async () => {
  answerFetch(async () =>
    Response.json(
      { code: "INVITATION_NOT_FOUND", message: "Invitation not found" },
      { status: 400 },
    ),
  );
  renderWithProviders(<InvitationContent id={ID} />);

  expect(
    await screen.findByRole("heading", { name: t("organizations.invitationPage.invalidTitle") }),
  ).toBeTruthy();
  expect(screen.queryByText(t("organizations.invitationPage.invalidDescription"))).not.toBeNull();
});

it("does not call the invitation dead when the service is down, and offers to retry", async () => {
  let down = true;
  answerFetch(async () =>
    down
      ? Response.json(
          problemDetails({
            code: "SERVICE_UNAVAILABLE",
            detail: "The API is unreachable",
          }),
          { status: 503 },
        )
      : Response.json({
          id: ID,
          email: "olive@example.test",
          role: "editor",
          organizationId: "org-1",
          inviterId: "user-2",
          status: "pending",
          expiresAt: "2099-01-01T00:00:00.000Z",
          organizationName: "Acme",
          organizationSlug: "acme",
          inviterEmail: "owner@example.test",
        }),
  );
  renderWithProviders(<InvitationContent id={ID} />);

  expect(await screen.findByText(t("auth.errors.unavailable"))).toBeTruthy();
  expect(screen.queryByText(t("organizations.invitationPage.invalidTitle"))).toBeNull();

  down = false;
  await userEvent.click(screen.getByRole("button", { name: t("common.retry") }));
  expect(
    await screen.findByRole("heading", {
      name: t("organizations.invitationPage.title", { organization: "Acme" }),
    }),
  ).toBeTruthy();
});
