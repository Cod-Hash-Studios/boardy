import { expect, it } from "bun:test";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SidebarProvider } from "@/components/ui/sidebar";
import { OrgSwitcher } from "@/modules/organizations/components/org-switcher";
import { answerFetch } from "../../helpers/fetch";
import {
  ORGANIZATION_A,
  ORGANIZATION_B,
  profile,
  sentRequest,
  signedInCache,
} from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();

it("names the switcher by the organization it shows, as a sighted person reads it", async () => {
  answerFetch(async () =>
    Response.json([
      { id: ORGANIZATION_A, name: "Acme", slug: "acme" },
      { id: ORGANIZATION_B, name: "Beta", slug: "beta" },
    ]),
  );
  renderWithProviders(
    <SidebarProvider>
      <OrgSwitcher />
    </SidebarProvider>,
    { queryClient: signedInCache(profile()) },
  );

  // WCAG 2.5.3: voice control says "click Acme", so the visible text opens the accessible name.
  const trigger = await screen.findByRole("button", { name: /^Acme/ });
  expect(trigger.textContent).toContain("Acme");
  expect(trigger.getAttribute("aria-label")).toBeNull();
  expect(trigger.textContent).toContain(t("organizations.switcher.label"));

  // Opened, it lists both under its label: a label outside its group throws as the menu opens.
  await userEvent.click(trigger);
  expect(await screen.findByRole("menuitemradio", { name: "Beta" })).not.toBeNull();
});

it("shows the one organization a person holds, at the top of the sidebar, to reach its settings", async () => {
  answerFetch(async () => Response.json([{ id: ORGANIZATION_A, name: "Acme", slug: "acme" }]));
  renderWithProviders(
    <SidebarProvider>
      <OrgSwitcher />
    </SidebarProvider>,
    { queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })) },
  );
  const trigger = await screen.findByRole("button", { name: /^Acme/ });
  await userEvent.click(trigger);
  expect(await screen.findByRole("menuitemradio", { name: "Acme" })).not.toBeNull();
});

/** The menu opened from `address`, « Beta » chosen, and where the page went. */
async function switchFrom(address: { pathname: string; search?: string }) {
  const activated: unknown[] = [];
  answerFetch(async (input, init) => {
    const { url, body } = sentRequest(input, init);
    if (url.pathname.endsWith("/set-active")) {
      activated.push(body);
      return Response.json({ id: ORGANIZATION_B });
    }
    return Response.json([
      { id: ORGANIZATION_A, name: "Acme", slug: "acme" },
      { id: ORGANIZATION_B, name: "Beta", slug: "beta" },
    ]);
  });
  const { router } = renderWithProviders(
    <SidebarProvider>
      <OrgSwitcher />
    </SidebarProvider>,
    {
      queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })),
      ...address,
    },
  );
  await userEvent.click(await screen.findByRole("button", { name: /^Acme/ }));
  await userEvent.click(await screen.findByRole("menuitemradio", { name: "Beta" }));
  await waitFor(() => expect(router).toHaveLength(1));
  // The session holds it too, for the next tab opened on a bare address.
  expect(activated).toEqual([{ organizationId: ORGANIZATION_B }]);
  return router;
}

it("moves the tab to the same page of the organization chosen", async () => {
  expect(await switchFrom({ pathname: "/fr/recents" })).toEqual([
    { method: "push", href: `/fr/recents?org=${ORGANIZATION_B}` },
  ]);
});

it("moves the tab from a project to the home of the organization chosen, which does not hold it", async () => {
  expect(
    await switchFrom({ pathname: "/fr/projets/33333333-3333-4333-8333-333333333333" }),
  ).toEqual([{ method: "push", href: `/fr/dashboard?org=${ORGANIZATION_B}` }]);
});
