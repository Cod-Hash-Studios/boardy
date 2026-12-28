import { expect, it } from "bun:test";
import type { RecentBoardDTO } from "@app/types/modules/boards/dto";
import type { ProjectDTO } from "@app/types/modules/projects/dto";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RecentBoards } from "@/modules/boards/components/recent-boards";
import { installApi, success } from "../../helpers/api";
import { ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

const board = (n: number, name: string): RecentBoardDTO => ({
  id: id(n),
  name,
  projectId: id(8),
  projectName: "Pomelo",
  preview: { w: 0, h: 0, nodes: [] },
  previewUrl: null,
  figures: { pages: 1, screens: 0, people: 1 },
  lastChangedAt: "2026-12-06T10:00:00.000Z",
  myAccess: "edit",
  revision: 1,
});
const folder = (n: number, name: string): ProjectDTO => ({
  id: id(n),
  name,
  logo: { color: "#ff7a45", image: null },
  figures: { boards: 1, people: 1, agents: 0 },
  myAccess: "edit",
  revision: 1,
});

function open() {
  installApi({
    "GET /api/v1/recent-boards": () => ({
      data: success([board(1, "App mockups"), board(2, "Écran de veille")]),
    }),
    "GET /api/v1/projects": () => ({
      data: success([folder(8, "Pomelo"), folder(9, "Veille")]),
    }),
    "GET /api/v1/boards": () => ({
      data: success([
        { id: id(2), name: "Écran de veille", projectId: id(8) },
        { id: id(3), name: "Veille du matin", projectId: id(9) },
      ]),
    }),
  });
  renderWithProviders(<RecentBoards markOf={() => null} />, {
    queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })),
  });
}

it("BRD-49: a search keeps the cards that hold it, then names the folders and the other boards", async () => {
  open();
  await screen.findByText("App mockups");
  await userEvent.type(screen.getByRole("searchbox"), "veille");
  expect(screen.queryByText("App mockups")).toBeNull();
  expect(screen.queryByText("Écran de veille")).not.toBeNull();
  const found = await screen.findByRole("list", { name: t("boards.recents.elsewhere") });
  await waitFor(() =>
    expect([...found.querySelectorAll("a")].map((link) => link.getAttribute("href"))).toEqual([
      `/projects/${id(9)}`,
      `/boards/${id(3)}`,
    ]),
  );
});

it("BRD-49: nothing found is said once the API has answered, and Escape gives the boards back", async () => {
  open();
  await screen.findByText("App mockups");
  const search = screen.getByRole("searchbox");
  await userEvent.type(search, "zzz");
  await screen.findByText(t("boards.recents.noneFoundTitle"));
  await userEvent.type(search, "{Escape}");
  expect(screen.queryByText("App mockups")).not.toBeNull();
});

it("goes to the search by Cmd or Ctrl and K", async () => {
  open();
  await screen.findByText("App mockups");
  await userEvent.keyboard("{Meta>}k{/Meta}");
  expect(document.activeElement).toBe(screen.getByRole("searchbox"));
});
