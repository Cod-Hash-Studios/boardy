import { expect, it } from "bun:test";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AdminUsersContent } from "@/modules/users/components/admin-users-content";
import { answerFetch } from "../../helpers/fetch";
import { profile, type SentRequest, sentRequest, signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();

function answerUserList() {
  const sent: SentRequest[] = [];
  answerFetch(async (input, init) => {
    const request = sentRequest(input, init);
    sent.push(request);
    return request.url.pathname.endsWith("/admin/list-users")
      ? Response.json({ users: [], total: 45, limit: 20, offset: 20 })
      : Response.json({ message: "Not found" }, { status: 404 });
  });
  return () => sent.filter((request) => request.url.pathname.endsWith("/admin/list-users"));
}

it("shows the search and the page the address names", async () => {
  const lists = answerUserList();
  renderWithProviders(<AdminUsersContent />, {
    queryClient: signedInCache(profile({ role: "admin" })),
    search: "?search=ann&page=2",
  });

  await waitFor(() => expect(lists()).toHaveLength(1));
  const query = lists()[0]?.url.searchParams;
  expect(query?.get("searchValue")).toBe("ann");
  expect(query?.get("offset")).toBe("20");
  expect(
    (
      screen.getByRole("searchbox", {
        name: t("users.searchLabel"),
      }) as HTMLInputElement
    ).value,
  ).toBe("ann");
});

it("says how many users the search found, and which page of how many, in a status a screen reader hears", async () => {
  answerUserList();
  renderWithProviders(<AdminUsersContent />, {
    queryClient: signedInCache(profile({ role: "admin" })),
    search: "?page=2",
  });

  const total = await screen.findByText(
    `${t("users.total", { count: 45 })} · ${t("users.pageOf", { page: 2, count: 3 })}`,
  );
  expect(total.getAttribute("role")).toBe("status");
});

it("labels the search with visible text, not only a placeholder that typing hides", () => {
  answerUserList();
  renderWithProviders(<AdminUsersContent />, {
    queryClient: signedInCache(profile({ role: "admin" })),
  });

  const label = screen.getByText(t("users.searchLabel"));
  expect(label.tagName).toBe("LABEL");
  expect(label.classList.contains("sr-only")).toBe(false);
  expect(screen.queryByRole("searchbox", { name: t("users.searchLabel") })).not.toBeNull();
});

it("puts a new search in the address with the first page, in one navigation", async () => {
  const lists = answerUserList();
  const { router } = renderWithProviders(<AdminUsersContent />, {
    queryClient: signedInCache(profile({ role: "admin" })),
    search: "?search=ann&page=2",
  });
  await waitFor(() => expect(lists()).toHaveLength(1));

  await userEvent.type(screen.getByRole("searchbox", { name: t("users.searchLabel") }), "ie");

  // One replace once the typing settles, the page dropped with the old term.
  await waitFor(() => expect(router).toHaveLength(1));
  expect(router[0]?.method).toBe("replace");
  const target = new URL(router[0]?.href ?? "", "http://localhost:3000");
  expect(target.pathname).toBe("/fr/admin/utilisateurs");
  expect(Object.fromEntries(target.searchParams)).toEqual({ search: "annie" });
  // Only the address changes the list.
  expect(lists()).toHaveLength(1);
});

function user(id: string, name: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name,
    email: `${name.toLowerCase()}@example.com`,
    emailVerified: true,
    role: "user",
    banned: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function answerUsers(users: ReturnType<typeof user>[]) {
  const sent: SentRequest[] = [];
  answerFetch(async (input, init) => {
    const request = sentRequest(input, init);
    sent.push(request);
    if (request.url.pathname.endsWith("/admin/list-users"))
      return Response.json({ users, total: users.length, limit: 20, offset: 0 });
    if (request.url.pathname.endsWith("/admin/ban-user")) return Response.json({ user: {} });
    return Response.json({ message: "Not found" }, { status: 404 });
  });
  return (path: string) => sent.filter((request) => request.url.pathname.endsWith(path));
}

it("asks Better Auth for the order the address names, and its header sorts the other way", async () => {
  const sent = answerUsers([user("u1", "Ann")]);
  const { router } = renderWithProviders(<AdminUsersContent />, {
    queryClient: signedInCache(profile({ role: "admin" })),
    search: "?sort=name&page=2",
  });

  const table = within(await screen.findByRole("table"));
  const query = sent("/admin/list-users")[0]?.url.searchParams;
  expect([query?.get("sortBy"), query?.get("sortDirection")]).toEqual(["name", "asc"]);
  const header = table.getByRole("columnheader", { name: t("users.columns.user") });
  expect(header.getAttribute("aria-sort")).toBe("ascending");

  await userEvent.click(within(header).getByRole("button", { name: t("users.columns.user") }));
  // The other way, from the first page, whose rows the order changes.
  const target = new URL(router.at(-1)?.href ?? "", "http://localhost:3000");
  expect(Object.fromEntries(target.searchParams)).toEqual({ sort: "-name" });
});

it("bans the users selected, one after the other, once asked, but never one's own account", async () => {
  const sent = answerUsers([
    user("u1", "Ann"),
    user("u2", "Bob"),
    user(profile().id, "Me", { role: "admin" }),
  ]);
  renderWithProviders(<AdminUsersContent />, {
    queryClient: signedInCache(profile({ role: "admin" })),
  });

  const table = within(await screen.findByRole("table"));
  expect(
    table.queryByRole("checkbox", { name: t("common.table.select", { name: "Me" }) }),
  ).toBeNull();
  await userEvent.click(table.getByRole("checkbox", { name: t("common.table.selectAll") }));
  await userEvent.click(screen.getByRole("button", { name: t("users.actions.banSelected") }));
  const dialog = await screen.findByRole("alertdialog", {
    name: t("users.banManyConfirm", { count: 2 }),
  });
  await userEvent.click(within(dialog).getByRole("button", { name: t("users.actions.ban") }));

  await waitFor(() => expect(sent("/admin/ban-user")).toHaveLength(2));
  expect(
    sent("/admin/ban-user").map((request) => (request.body as { userId: string }).userId),
  ).toEqual(["u1", "u2"]);
});

it("says, when the search finds no one, why with a title and a sentence, as every empty screen", async () => {
  answerUserList();
  renderWithProviders(<AdminUsersContent />, {
    queryClient: signedInCache(profile({ role: "admin" })),
    search: "?search=zz",
  });

  const title = await screen.findByText(t("users.empty.title"));
  expect(title.closest("[data-slot=empty]")).not.toBeNull();
  expect(screen.queryByText(t("users.empty.description"))).not.toBeNull();
});
