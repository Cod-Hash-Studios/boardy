import { expect, it } from "bun:test";
import { organizationsKeys } from "@app/data/modules/organizations/keys";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { InOrganization, ShownOrganizationProvider } from "@/components/shown-organization";
import { Link, useRouter } from "@/i18n/navigation";
import { boardGone } from "@/modules/boards/components/board-gone";
import { OrganizationAddress } from "@/modules/organizations/components/organization-address";
import { answerFetch } from "../../helpers/fetch";
import { ORGANIZATION_A, ORGANIZATION_B, signedInCache } from "../../helpers/fixtures";
import { renderWithProviders } from "../../helpers/render";

const PROJECT = "33333333-3333-4333-8333-333333333333";
const BOARD = "44444444-4444-4444-8444-444444444444";

const ACME = { id: ORGANIZATION_A, name: "Acme", slug: "acme" };
const BETA = { id: ORGANIZATION_B, name: "Beta", slug: "beta" };

/** A tab the server drew on Acme, at `address`, for a person of `organizations`. */
function tab(ui: ReactNode, address: string, organizations = [ACME, BETA]) {
  window.history.replaceState(null, "", address);
  const { pathname, searchParams } = new URL(window.location.href);
  const queryClient = signedInCache();
  queryClient.setQueryData(organizationsKeys.list(), organizations);
  return renderWithProviders(
    <ShownOrganizationProvider organizationId={ORGANIZATION_A}>
      <OrganizationAddress>{ui}</OrganizationAddress>
    </ShownOrganizationProvider>,
    { queryClient, pathname, search: searchParams.toString() },
  );
}

it("writes the organization shown into an address that names none, its own query kept", async () => {
  tab(null, "/fr/parametres/profil?from=bookmark");
  await waitFor(() => expect(window.location.search).toBe(`?from=bookmark&org=${ORGANIZATION_A}`));
});

it("takes the only one a person has out of the address, which opens in it without", async () => {
  tab(null, `/fr/recents?from=mail&org=${ORGANIZATION_A}`, [ACME]);
  await waitFor(() => expect(window.location.search).toBe("?from=mail"));
});

it("leaves an address as it is: a project's or a board's, and any of a person of one", async () => {
  tab(null, `/fr/projets/${PROJECT}`);
  await act(async () => {});
  expect(window.location.search).toBe("");
  tab(null, "/fr/recents", [ACME]);
  await act(async () => {});
  expect(window.location.search).toBe("");
});

it("writes nothing as the list changes, which would drop the move on its way, nor as a sign-out empties it", async () => {
  const { queryClient } = tab(<Ways />, "/fr/recents", [ACME]);
  act(() => void queryClient.setQueryData(organizationsKeys.list(), [ACME, BETA]));
  // The links say it from there on.
  await waitFor(() => expect(href("Recents")).toBe(`/fr/recents?org=${ORGANIZATION_A}`));
  expect(window.location.search).toBe("");
  answerFetch(async () => new Response(null, { status: 401 }));
  act(() => void queryClient.resetQueries({ queryKey: organizationsKeys.list() }));
  await waitFor(() => expect(href("Recents")).toBe("/fr/recents"));
  expect(window.location.search).toBe("");
});

function Ways() {
  const router = useRouter();
  return (
    <>
      <Link href="/recents">Recents</Link>
      <Link href={{ pathname: "/settings/members", query: { from: "home" } }}>Members</Link>
      <Link href={{ pathname: "/dashboard", query: { org: ORGANIZATION_B } }}>Other</Link>
      <Link href={{ pathname: "/boards/[boardId]", params: { boardId: BOARD } }}>Board</Link>
      <Link href="/login">Login</Link>
      <button type="button" onClick={() => router.push("/dashboard")}>
        Home
      </button>
      <button
        type="button"
        onClick={() =>
          router.replace({ pathname: "/projects/[projectId]", params: { projectId: PROJECT } })
        }
      >
        Project
      </button>
    </>
  );
}

const href = (name: string) => screen.getByRole("link", { name }).getAttribute("href");

it("keeps the organization in every link and push to a page that names none, so a new tab opens in it", async () => {
  const { router } = tab(<Ways />, `/fr/recents?org=${ORGANIZATION_A}`);

  expect(href("Recents")).toBe(`/fr/recents?org=${ORGANIZATION_A}`);
  expect(href("Members")).toBe(`/fr/parametres/membres?from=home&org=${ORGANIZATION_A}`);
  // One the link names itself is kept.
  expect(href("Other")).toBe(`/fr/dashboard?org=${ORGANIZATION_B}`);
  expect(href("Login")).not.toContain("org=");
  expect(href("Board")).not.toContain("org=");

  await userEvent.click(screen.getByRole("button", { name: "Home" }));
  await userEvent.click(screen.getByRole("button", { name: "Project" }));
  expect(router).toEqual([
    { method: "push", href: `/fr/dashboard?org=${ORGANIZATION_A}` },
    { method: "replace", href: `/fr/projets/${PROJECT}` },
  ]);
});

it("names no organization in the links of a person of one", async () => {
  const { router } = tab(<Ways />, "/fr/recents", [ACME]);
  expect(href("Recents")).toBe("/fr/recents");
  await userEvent.click(screen.getByRole("button", { name: "Home" }));
  expect(router).toEqual([{ method: "push", href: "/fr/dashboard" }]);
});

it("MEM-12: a board closed to them while open leads to the home of its organization", () => {
  tab(
    <InOrganization id={ORGANIZATION_B}>{boardGone.shown}</InOrganization>,
    `/fr/tableaux/${BOARD}`,
  );
  expect(screen.getByRole("link").getAttribute("href")).toBe(`/fr/dashboard?org=${ORGANIZATION_B}`);
});
