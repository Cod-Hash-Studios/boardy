import { expect, it } from "bun:test";
import { useMe } from "@app/data/modules/users/hooks";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AccountNameForm } from "@/modules/account/components/account-name-form";
import { installApi, success } from "../../helpers/api";
import { profile, signedInCache } from "../../helpers/fixtures";
import { asWritten, messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const conflictTitle = () => screen.queryByText(t("common.conflict.title"), asWritten);

async function rename(to: string) {
  const field = screen.getByLabelText(t("account.name"));
  await userEvent.clear(field);
  await userEvent.type(field, to);
  await userEvent.click(screen.getByRole("button", { name: t("account.save") }));
}

function OnTheProfile() {
  const { data } = useMe();
  return data ? <AccountNameForm user={data} /> : null;
}

it("renames at the revision it read, and the next rename at the one answered", async () => {
  // Each rename raises the revision the next profile read holds.
  let current = profile({ name: "Olive", revision: 2 });
  const calls = installApi({
    "PATCH /api/v1/me": (call) => {
      current = {
        ...current,
        name: (call.body as { name: string }).name,
        revision: current.revision + 1,
      };
      return { data: success(current) };
    },
    "GET /api/v1/me": () => ({ data: success(current) }),
  });
  renderWithProviders(<OnTheProfile />, { queryClient: signedInCache(current) });
  await rename("Olive Owner");
  await screen.findByText(t("account.saved"), asWritten);
  await rename("Olive O.");
  await waitFor(() => expect(calls.filter((call) => call.method === "PATCH")).toHaveLength(2));
  expect(
    calls.filter((call) => call.method === "PATCH").map(({ headers }) => headers?.["If-Match"]),
  ).toEqual(['"2"', '"3"']);
});

it("says when another tab renamed the account first, and never saves over it unasked", async () => {
  // Another tab saved revision 3, which the profile read after the 412 brings here.
  const elsewhere = profile({ name: "Olive Elsewhere", revision: 3 });
  const calls = installApi({
    "PATCH /api/v1/me": () => ({
      error: { status: 412, code: "REVISION_CHANGED", message: "Changed since revision 2" },
    }),
    "GET /api/v1/me": () => ({ data: success(elsewhere) }),
  });
  renderWithProviders(<OnTheProfile />, {
    queryClient: signedInCache(profile({ name: "Olive", revision: 2 })),
  });
  await rename("Olive Owner");
  await waitFor(() => expect(conflictTitle()).not.toBeNull());
  expect(screen.queryByText(t("common.errors.REVISION_CHANGED"), asWritten)).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: t("account.save") }));
  const patches = () => calls.filter((call) => call.method === "PATCH");
  await waitFor(() => expect(patches()).toHaveLength(2));
  expect(patches().map(({ headers }) => headers?.["If-Match"])).toEqual(['"2"', '"2"']);
});
