import { expect, it } from "bun:test";
import type { ProjectDTO } from "@app/types/modules/projects/dto";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AppSidebar } from "@/app/[locale]/(app)/_components/app-sidebar";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { installApi, success } from "../../helpers/api";
import { answerFetch } from "../../helpers/fetch";
import { fullOrganization, ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();

/** The organizations Better Auth lists, the active one's members, and an organization with no project yet. */
const POMELO: ProjectDTO = {
  id: "00000000-0000-4000-8000-0000000000c1",
  name: "Pomelo",
  logo: { color: "#ff7a45", image: null },
  figures: { boards: 4, people: 3, agents: 1 },
  myAccess: "edit",
  revision: 1,
};

function answerShell(organizations: unknown[], projects: ProjectDTO[] = []) {
  installApi({ "GET /api/v1/projects": () => ({ data: success(projects) }) });
  answerFetch(async (input) => {
    const path = new URL(input instanceof Request ? input.url : String(input)).pathname;
    if (path.endsWith("/get-full-organization"))
      return Response.json(fullOrganization(ORGANIZATION_A, "Acme", profile()));
    return Response.json(organizations);
  });
}

/** The administration's sidebar, whose entries are pages: Boardy's own is its projects. */
function renderOn(pathname: string) {
  answerShell([]);
  renderWithProviders(
    <SidebarProvider>
      <AppSidebar />
    </SidebarProvider>,
    { queryClient: signedInCache(profile({ role: "admin" })), pathname },
  );
  const nav = screen.getByRole("navigation", { name: t("common.nav.label") });
  return [...nav.querySelectorAll("a")];
}

function currentness(links: HTMLAnchorElement[]) {
  return Object.fromEntries(
    links.map((link) => [link.textContent, link.getAttribute("aria-current")]),
  );
}

it("marks the link of the page shown as the current page, and no other", () => {
  const links = renderOn("/admin/users");
  expect(currentness(links)).toEqual({
    ...Object.fromEntries(links.map((link) => [link.textContent, null])),
    [t("users.nav")]: "page",
  });
});

it("marks the section of a page below it, such as a detail page", () => {
  const links = renderOn("/admin/users/0b0c8f8e-3a9d-4c1e-9f2a-6d1e2b3c4d5e");
  expect(currentness(links)).toEqual({
    ...Object.fromEntries(links.map((link) => [link.textContent, null])),
    [t("users.nav")]: "true",
  });
});

it("shows each entry's icon beside its label, hidden from a screen reader", () => {
  const links = renderOn("/admin/users");
  expect(links.length).toBeGreaterThan(0);
  for (const link of links) {
    const icon = link.querySelector("svg");
    expect(`${link.textContent}: ${icon?.getAttribute("aria-hidden") ?? "no icon"}`).toBe(
      `${link.textContent}: true`,
    );
  }
});

function renderFoldable() {
  answerShell([{ id: ORGANIZATION_A, name: "Acme", slug: "acme" }], [POMELO]);
  const result = renderWithProviders(
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset />
    </SidebarProvider>,
    {
      queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })),
      pathname: "/dashboard",
    },
  );
  const sidebar = () => result.container.querySelector("[data-slot=sidebar]");
  // The header's control; the rail's edge, out of the tab order, toggles it too.
  const fold = () => {
    const control = result.container.querySelector<HTMLButtonElement>("[data-sidebar=trigger]");
    expect(control?.getAttribute("aria-label")).toBe(t("common.ui.toggleSidebar"));
    return control as HTMLButtonElement;
  };
  return { ...result, sidebar, fold };
}

it("puts the organization at the top, then its projects as the navigation, Nouveau projet last", async () => {
  renderFoldable();
  expect(await screen.findByRole("button", { name: /^Acme/ })).not.toBeNull();
  const nav = screen.getByRole("navigation", { name: t("common.nav.label") });
  expect(within(nav).getByText(t("projects.list")).dataset.sidebar).toBe("group-label");
  await within(nav).findByRole("link", { name: /Pomelo/ });
  const items = [...nav.querySelectorAll("a, button")];
  expect(items.at(-1)?.textContent).toBe(t("projects.newProject"));
});

it("folds to its rail from its own control, and the rail's control unfolds it", async () => {
  const { sidebar, fold } = renderFoldable();
  expect(sidebar()?.getAttribute("data-state")).toBe("expanded");

  await userEvent.click(fold());
  await waitFor(() => expect(sidebar()?.getAttribute("data-state")).toBe("collapsed"));
  expect(sidebar()?.getAttribute("data-collapsible")).toBe("icon");
  // Folded, each destination keeps its name, which its tooltip shows.
  const nav = screen.getByRole("navigation", { name: t("common.nav.label") });
  await within(nav).findByRole("link", { name: /Pomelo/ });

  const unfold = fold();
  unfold.focus();
  await userEvent.keyboard("{Enter}");
  await waitFor(() => expect(sidebar()?.getAttribute("data-state")).toBe("expanded"));
});

it("folds and unfolds by Ctrl or Cmd and B", async () => {
  const { sidebar } = renderFoldable();
  await userEvent.keyboard("{Control>}b{/Control}");
  await waitFor(() => expect(sidebar()?.getAttribute("data-state")).toBe("collapsed"));
  await userEvent.keyboard("{Meta>}b{/Meta}");
  await waitFor(() => expect(sidebar()?.getAttribute("data-state")).toBe("expanded"));
});

it("stands Home, Library and Recents over the folders, and marks the page shown", async () => {
  renderFoldable();
  const nav = screen.getByRole("navigation", { name: t("common.nav.label") });
  await within(nav).findByRole("link", { name: /Pomelo/ });
  const links = [...nav.querySelectorAll("a")].slice(0, 3);
  expect(currentness(links)).toEqual({
    [t("common.nav.dashboard")]: "page",
    [t("common.nav.library")]: null,
    [t("common.nav.recents")]: null,
  });
  expect(links.map((link) => link.getAttribute("href"))).toEqual([
    "/dashboard",
    "/library",
    "/recents",
  ]);
});
