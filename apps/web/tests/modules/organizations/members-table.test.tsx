import { expect, it } from "bun:test";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MembersTable } from "@/modules/organizations/components/members-table";
import type { OrganizationMember } from "@/modules/organizations/hooks";
import { answerFetch } from "../../helpers/fetch";
import { ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { expectFocusAfterRemoval } from "../../helpers/focus";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();

function member(id: string, name: string, role: string) {
  return {
    id: `member-${id}`,
    organizationId: ORGANIZATION_A,
    userId: id,
    role,
    createdAt: "2026-01-01T00:00:00.000Z",
    user: { id, name, email: `${id}@example.test`, image: null },
  } as unknown as OrganizationMember;
}

/** Opens a row's menu, in the table rather than the phone's cards. */
async function openMenu(name: string) {
  await userEvent.click(
    within(screen.getByRole("table")).getByRole("button", {
      name: t("common.table.actionsFor", { name }),
    }),
  );
}

it("changes a member's role through their row's menu, in a dialog naming them", async () => {
  const me = profile();
  answerFetch(async () => Response.json({ member: { id: "member-u-bob", role: "admin" } }));
  renderWithProviders(
    <MembersTable
      members={[member(me.id, me.name, "owner"), member("u-bob", "Bob", "editor")]}
      currentUserId={me.id}
      myRole="owner"
    />,
    { queryClient: signedInCache(me), shown: ORGANIZATION_A },
  );

  await openMenu("Bob");
  await userEvent.click(
    await screen.findByRole("menuitem", { name: t("organizations.members.changeRole") }),
  );
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.queryByText("Bob")).not.toBeNull();
  const member_ = dialog.getByRole("radio", { name: t("organizations.roles.editor") });
  expect(member_.getAttribute("aria-checked")).toBe("true");
  await userEvent.click(dialog.getByRole("radio", { name: t("organizations.roles.admin") }));
  await userEvent.click(dialog.getByRole("button", { name: t("organizations.members.save") }));
  expect(await screen.findByText(t("organizations.members.roleChanged"))).toBeTruthy();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("shows a role the product does not manage as stored, and offers no change of it", async () => {
  const me = profile();
  renderWithProviders(
    <MembersTable
      members={[member(me.id, me.name, "owner"), member("u-dan", "Dan", "billing")]}
      currentUserId={me.id}
      myRole="owner"
    />,
    { queryClient: signedInCache(me) },
  );

  const table = within(screen.getByRole("table"));
  expect(
    table.queryByText(t("organizations.members.roleUnmanaged", { role: "billing" })),
  ).not.toBeNull();
  await openMenu("Dan");
  expect(
    await screen.findByRole("menuitem", { name: t("organizations.members.remove") }),
  ).toBeTruthy();
  expect(
    screen.queryByRole("menuitem", { name: t("organizations.members.changeRole") }),
  ).toBeNull();
});

it("keeps the focus in the table once a removed member's row has left it", async () => {
  const me = profile();
  const everyone = [member(me.id, me.name, "owner"), member("u-bob", "Bob", "editor")];
  answerFetch(async () => Response.json({ member: everyone[1] }));
  const { rerender } = renderWithProviders(
    <MembersTable members={everyone} currentUserId={me.id} myRole="owner" />,
    { queryClient: signedInCache(me) },
  );

  await userEvent.click(
    within(screen.getByRole("table")).getByRole("button", {
      name: t("common.table.actionsFor", { name: "Bob" }),
    }),
  );
  await userEvent.click(
    await screen.findByRole("menuitem", { name: t("organizations.members.remove") }),
  );
  const dialog = await screen.findByRole("alertdialog");
  await userEvent.click(
    within(dialog).getByRole("button", { name: t("organizations.members.remove") }),
  );
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  // Bob's row leaves with the button the dialog returned the focus to.
  rerender(<MembersTable members={everyone.slice(0, 1)} currentUserId={me.id} myRole="owner" />);

  const region = await expectFocusAfterRemoval();
  expect(region.contains(screen.getByRole("table"))).toBe(true);
});

it("names the table, so a screen reader's list of tables says what each holds", () => {
  const me = profile();
  renderWithProviders(
    <MembersTable
      members={[member(me.id, me.name, "owner")]}
      currentUserId={me.id}
      myRole="owner"
    />,
    { queryClient: signedInCache(me) },
  );

  expect(screen.queryByRole("table", { name: t("organizations.members.title") })).not.toBeNull();
});

/** Written out rather than read from the permission table, so granting admins `manageOwners` fails it. */
it("shows an admin no control over an owner, and no owner's role to grant", async () => {
  const me = profile();
  renderWithProviders(
    <MembersTable
      members={[
        member("u-olivia", "Olivia", "owner"),
        member(me.id, me.name, "admin"),
        member("u-bob", "Bob", "editor"),
      ]}
      currentUserId={me.id}
      myRole="admin"
    />,
    { queryClient: signedInCache(me) },
  );

  const table = within(screen.getByRole("table"));
  expect(
    table.queryByRole("button", { name: t("common.table.actionsFor", { name: "Olivia" }) }),
  ).toBeNull();

  await openMenu("Bob");
  await userEvent.click(
    await screen.findByRole("menuitem", { name: t("organizations.members.changeRole") }),
  );
  const dialog = within(await screen.findByRole("dialog"));
  const offered = dialog.getAllByRole("radio").map((radio) => radio.parentElement?.textContent);
  expect(offered).not.toContain(t("organizations.roles.owner"));
  expect(offered).toContain(t("organizations.roles.admin"));
});
