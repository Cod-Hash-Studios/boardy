import { expect, it } from "bun:test";
import { screen, waitFor } from "@testing-library/react";
import { ResumeOrganization } from "@/modules/organizations/components/resume-organization";
import { answerFetch } from "../../helpers/fetch";
import { ORGANIZATION_A, profile, sentRequest, signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();

it("makes the first organization the person holds active, once, then renders the page again", async () => {
  const activated: unknown[] = [];
  answerFetch(async (input, init) => {
    const request = sentRequest(input, init);
    if (request.url.pathname.endsWith("/organization/list"))
      return Response.json([{ id: ORGANIZATION_A, name: "Acme", slug: "acme" }]);
    activated.push(request.body);
    return Response.json({ id: ORGANIZATION_A, name: "Acme", slug: "acme" });
  });
  const { router } = renderWithProviders(<ResumeOrganization />, {
    queryClient: signedInCache(profile({ activeOrganizationId: null })),
  });

  expect(await screen.findByText(t("organizations.resume.loading"))).not.toBeNull();
  await waitFor(() => expect(router).toContainEqual({ method: "refresh" }));
  expect(activated).toEqual([{ organizationId: ORGANIZATION_A }]);
});

it("says so when it holds none to open", async () => {
  answerFetch(async () => Response.json([]));
  renderWithProviders(<ResumeOrganization />, {
    queryClient: signedInCache(profile({ activeOrganizationId: null })),
  });
  expect(await screen.findByText(t("organizations.resume.error"))).not.toBeNull();
});
