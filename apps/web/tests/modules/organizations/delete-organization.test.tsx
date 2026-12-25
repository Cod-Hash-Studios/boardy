import { expect, it } from "bun:test";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DeleteOrganizationForm } from "@/modules/organizations/components/delete-organization";
import { answerFetch } from "../../helpers/fetch";
import { ORGANIZATION_A, profile, sentRequest, signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();

function render() {
  return renderWithProviders(<DeleteOrganizationForm name="Acme" />, {
    queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })),
    shown: ORGANIZATION_A,
  });
}

it("asks for the name typed in full, and sends nothing until it is", async () => {
  let sent = 0;
  answerFetch(async () => {
    sent += 1;
    return Response.json({ id: ORGANIZATION_A });
  });
  render();
  await userEvent.type(
    screen.getByLabelText(t("organizations.delete.confirmLabel", { name: "Acme" })),
    "acme",
  );
  await userEvent.click(screen.getByRole("button", { name: t("organizations.delete.submit") }));
  expect(await screen.findByText(t("organizations.delete.mismatch"))).not.toBeNull();
  expect(sent).toBe(0);
});

it("deletes the organization the page shows once its name is typed, then goes to the dashboard", async () => {
  const sent: unknown[] = [];
  answerFetch(async (input, init) => {
    sent.push(sentRequest(input, init).body);
    return Response.json({ id: ORGANIZATION_A, name: "Acme" });
  });
  const { router } = render();
  await userEvent.type(
    screen.getByLabelText(t("organizations.delete.confirmLabel", { name: "Acme" })),
    "Acme",
  );
  await userEvent.click(screen.getByRole("button", { name: t("organizations.delete.submit") }));
  await screen.findByText(t("organizations.delete.deleted", { name: "Acme" }));
  expect(sent).toEqual([{ organizationId: ORGANIZATION_A }]);
  await waitFor(() => expect(router).toContainEqual({ method: "push", href: "/fr/dashboard" }));
});
