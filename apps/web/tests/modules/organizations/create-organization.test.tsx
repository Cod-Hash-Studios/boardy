import { expect, it } from "bun:test";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CreateOrganizationForm } from "@/modules/organizations/components/create-organization";
import { answerFetch } from "../../helpers/fetch";
import { ORGANIZATION_B, profile, sentRequest, signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();

it("creates another organization, and shows it in this tab, on the page one is on", async () => {
  const sent: { name?: string; slug?: string; keepCurrentActiveOrganization?: boolean }[] = [];
  answerFetch(async (input, init) => {
    sent.push(sentRequest(input, init).body as (typeof sent)[number]);
    return Response.json({ id: ORGANIZATION_B, name: "Beta", slug: "beta-1a2b3c4d" });
  });
  const { router } = renderWithProviders(<CreateOrganizationForm />, {
    queryClient: signedInCache(profile()),
    pathname: "/fr/parametres/organisation",
  });

  await userEvent.type(screen.getByLabelText(t("organizations.create.name")), "Beta");
  await userEvent.click(screen.getByRole("button", { name: t("organizations.create.submit") }));
  await screen.findByText(t("organizations.create.created", { name: "Beta" }));
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ name: "Beta", keepCurrentActiveOrganization: false });
  expect(sent[0]?.slug).toMatch(/^beta-[0-9a-f]{8}$/);
  await waitFor(() =>
    expect(router).toEqual([
      { method: "push", href: `/fr/parametres/organisation?org=${ORGANIZATION_B}` },
    ]),
  );
});
