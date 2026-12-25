import { expect, it } from "bun:test";
import { screen } from "@testing-library/react";
import { NothingOpen } from "@/modules/auth/components/nothing-open";
import { signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();

it("AUTH-14: says nothing is open any more, and offers an organization of one's own or signing out", () => {
  renderWithProviders(<NothingOpen create={<button type="button">create</button>} />, {
    queryClient: signedInCache(),
  });
  expect(screen.queryByRole("heading", { name: t("auth.nothingOpen.title") })).not.toBeNull();
  expect(screen.queryByRole("button", { name: "create" })).not.toBeNull();
  expect(screen.queryByRole("button", { name: t("auth.nothingOpen.signOut") })).not.toBeNull();
});
