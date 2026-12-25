import { expect, it } from "bun:test";
import { useOrganizationId } from "@app/data/modules/users/hooks";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import {
  InOrganization,
  ShownOrganizationProvider,
  useLeaveShownOrganization,
} from "@/components/shown-organization";
import { ORGANIZATION_A, ORGANIZATION_B, profile, signedInCache } from "../helpers/fixtures";
import { renderWithProviders } from "../helpers/render";

const PROJECT = "33333333-3333-4333-8333-333333333333";

/** Every organization a component read while it was on screen, in order. */
function Shown({ read = [] }: { read?: (string | null)[] }) {
  const organizationId = useOrganizationId();
  read.push(organizationId);
  return <output>{organizationId}</output>;
}

function tab(
  ui: ReactNode,
  { served, held = served, ...address }: { served: string; held?: string } & Address,
) {
  return renderWithProviders(
    <ShownOrganizationProvider organizationId={served}>{ui}</ShownOrganizationProvider>,
    { queryClient: signedInCache(profile({ activeOrganizationId: held })), ...address },
  );
}
type Address = { pathname: string; search?: string };

it("shows the organization its address names, another held by the session", () => {
  tab(<Shown />, {
    served: ORGANIZATION_A,
    held: ORGANIZATION_B,
    pathname: "/fr/recents",
    search: `org=${ORGANIZATION_A}`,
  });
  expect(screen.getByRole("status").textContent).toBe(ORGANIZATION_A);
});

it("follows the address as it moves, by a link, Back or Forward, the server not asked again", () => {
  // The layout keeps what it was served with; only the address changed.
  tab(<Shown />, {
    served: ORGANIZATION_A,
    pathname: "/fr/recents",
    search: `org=${ORGANIZATION_B}`,
  });
  expect(screen.getByRole("status").textContent).toBe(ORGANIZATION_B);
});

it("shows a page of another organization in that one, nothing of it read in the one before", () => {
  const read: (string | null)[] = [];
  tab(
    <InOrganization id={ORGANIZATION_B}>
      <Shown read={read} />
    </InOrganization>,
    { served: ORGANIZATION_A, pathname: `/fr/projets/${PROJECT}` },
  );
  expect(new Set(read)).toEqual(new Set([ORGANIZATION_B]));
});

function Leave() {
  const leave = useLeaveShownOrganization();
  return (
    <button type="button" onClick={leave}>
      Leave
    </button>
  );
}

it("leaves an organization for a home that names none, nothing of it shown meanwhile", async () => {
  const { router } = tab(
    <>
      <Shown />
      <Leave />
    </>,
    { served: ORGANIZATION_A, pathname: `/fr/projets/${PROJECT}` },
  );
  await userEvent.click(screen.getByRole("button", { name: "Leave" }));
  expect(screen.getByRole("status").textContent).toBe("");
  expect(router).toEqual([{ method: "push", href: "/fr/dashboard" }, { method: "refresh" }]);
});
