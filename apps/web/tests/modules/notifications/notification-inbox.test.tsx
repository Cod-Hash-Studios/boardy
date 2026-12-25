import { expect, it } from "bun:test";
import type { CursorPageResponse } from "@app/types";
import type { NotificationDTO } from "@app/types/modules/notifications/dto";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NotificationInbox } from "@/modules/notifications/components/notification-inbox";
import { installApi } from "../../helpers/api";
import { signedInCache } from "../../helpers/fixtures";
import { renderWithProviders } from "../../helpers/render";

const ROW: NotificationDTO = {
  id: "22222222-2222-4222-8222-222222222222",
  type: "broadcast_sent",
  title: "Invitation reçue",
  body: "Acme vous invite.",
  link: "/invitations/33333333-3333-4333-8333-333333333333",
  organizationId: null,
  readAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
};

it("marks a row opened, then follows its link to its route", async () => {
  const opened: string[] = [];
  installApi({
    "GET /api/v1/notifications": () => {
      const page: CursorPageResponse<NotificationDTO> = {
        data: [ROW],
        page: { nextCursor: null, limit: 20 },
      };
      return { data: page };
    },
    "POST /api/v1/notifications/{id}/opened": ({ path }) => {
      opened.push(path);
      return { data: null };
    },
  });
  const { router } = renderWithProviders(<NotificationInbox />, { queryClient: signedInCache() });

  await userEvent.click(await screen.findByRole("button", { name: /Invitation reçue/ }));

  await waitFor(() =>
    expect(router).toContainEqual({
      method: "push",
      href: "/fr/invitations/33333333-3333-4333-8333-333333333333",
    }),
  );
  expect(opened).toEqual([`/api/v1/notifications/${ROW.id}/opened`]);
});
