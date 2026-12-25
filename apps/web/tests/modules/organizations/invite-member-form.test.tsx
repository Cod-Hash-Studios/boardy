import { expect, it } from "bun:test";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { InviteMemberForm } from "@/modules/organizations/components/invite-member-form";
import { answerFetch } from "../../helpers/fetch";
import { ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();

it("says on the email field that the person is already a member, and focuses it", async () => {
  answerFetch(async () =>
    Response.json(
      { code: "USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION", message: "Already a member" },
      { status: 400 },
    ),
  );
  renderWithProviders(<InviteMemberForm />, {
    queryClient: signedInCache(profile()),
    shown: ORGANIZATION_A,
  });
  const email = screen.getByLabelText(t("organizations.invite.emailLabel"));

  await userEvent.type(email, "bob@example.test");
  await userEvent.click(screen.getByRole("button", { name: t("organizations.invite.submit") }));

  await waitFor(() => expect(email.getAttribute("aria-invalid")).toBe("true"));
  const described = (email.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id)?.textContent);
  expect(described).toContain(t("auth.errors.alreadyMember"));
  expect(document.activeElement).toBe(email);
  expect(screen.getAllByText(t("auth.errors.alreadyMember"))).toHaveLength(1);
});
