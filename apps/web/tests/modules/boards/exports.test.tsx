import { expect, it } from "bun:test";
import type { ExportDTO } from "@app/types/modules/screens/dto";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BoardMore } from "@/modules/boards/components/board-exports";
import { installApi, success } from "../../helpers/api";
import { ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const BOARD = "00000000-0000-4000-8000-0000000000b1";
const PAGE = "00000000-0000-4000-8000-0000000000e1";
const EXPORT = "00000000-0000-4000-8000-0000000000f1";

const failedAs = (failure: ExportDTO["failure"]): ExportDTO => ({
  id: EXPORT,
  boardId: BOARD,
  kind: "pdf",
  status: "failed",
  failure,
  url: null,
  expiresAt: null,
  createdAt: "2026-12-07T10:00:00.000Z",
  revision: 2,
});

async function exportThePage(job: ExportDTO) {
  installApi({
    "POST /api/v1/boards/{id}/exports": () => ({
      data: success({ ...job, status: "pending", failure: null }),
    }),
    "GET /api/v1/exports/{id}": () => ({ data: success(job) }),
  });
  renderWithProviders(
    <BoardMore
      acts={[]}
      boardId={BOARD}
      pageId={PAGE}
      selection={{ screens: [], section: null }}
    />,
    { queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })) },
  );
  await userEvent.click(screen.getByRole("button", { name: t("boards.board.more") }));
  await userEvent.click(await screen.findByRole("menuitem", { name: t("boards.exports.page") }));
}

it("says an export too large to prepare is too large, and how to make it smaller", async () => {
  await exportThePage(failedAs("too_large"));
  expect(await screen.findByText(t("boards.exports.tooLarge"))).toBeDefined();
  expect(screen.queryByText(t("boards.exports.failed"))).toBeNull();
});

it("says any other failure as one to start again", async () => {
  await exportThePage(failedAs("error"));
  expect(await screen.findByText(t("boards.exports.failed"))).toBeDefined();
});
