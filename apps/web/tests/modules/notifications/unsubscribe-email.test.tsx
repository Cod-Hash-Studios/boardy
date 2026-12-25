import { expect, it } from "bun:test";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { UnsubscribeEmail } from "@/modules/notifications/components/unsubscribe-email";
import { installApi } from "../../helpers/api";
import { messageOf, renderWithProviders } from "../../helpers/render";

const message = messageOf();
const t = (key: string) => message(`notifications.unsubscribe.${key}`);

it("posts the link's token once the person confirms, never on opening the page", async () => {
  const posted: string[] = [];
  installApi({
    "POST /api/v1/public/notifications/unsubscribe": ({ path }) => {
      posted.push(path);
      return { data: null };
    },
  });
  renderWithProviders(<UnsubscribeEmail token="user.type.mac" />);
  expect(posted).toEqual([]);

  await userEvent.click(screen.getByRole("button", { name: t("confirm") }));

  expect(await screen.findByRole("heading", { name: t("doneTitle") })).not.toBeNull();
  expect(posted).toEqual(["/api/v1/public/notifications/unsubscribe?token=user.type.mac"]);
});

it("says a link that no longer holds, on the page's banner", async () => {
  installApi({
    "POST /api/v1/public/notifications/unsubscribe": () => ({
      error: { status: 401, code: "UNAUTHORIZED", message: "The unsubscribe token does not hold" },
    }),
  });
  renderWithProviders(<UnsubscribeEmail token="user.type.altered" />);
  await userEvent.click(screen.getByRole("button", { name: t("confirm") }));
  expect(await screen.findByText(message("notifications.errors.UNAUTHORIZED"))).not.toBeNull();
  expect(screen.queryByRole("heading", { name: t("doneTitle") })).toBeNull();
});

it("offers nothing to post for a link without its token", () => {
  renderWithProviders(<UnsubscribeEmail token={null} />);
  expect(screen.queryByRole("heading", { name: t("invalidTitle") })).not.toBeNull();
  expect(screen.queryByRole("button", { name: t("confirm") })).toBeNull();
});
