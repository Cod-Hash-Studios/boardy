import { expect, it } from "bun:test";
import type { BoardCardDTO, BoardDTO } from "@app/types/modules/boards/dto";
import type { ProjectDTO } from "@app/types/modules/projects/dto";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Keyboard, Settings2 } from "lucide-react";
import type { BoardAct } from "@/modules/boards/components/board-acts";
import { BoardMenu, type BoardMenuProps } from "@/modules/boards/components/board-menu";
import { BoardSettings } from "@/modules/boards/components/board-settings";
import { useBoardPreferences } from "@/stores/board-preferences";
import { type ApiCall, installApi, kept, success } from "../../helpers/api";
import { ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

/** The board's menu and its settings (`BOARD · Menu`, BRD-35 to BRD-42). */

const t = messageOf();
const POMELO = "00000000-0000-4000-8000-0000000000c1";
const DOVETAIL = "00000000-0000-4000-8000-0000000000c2";
const BOARD = "00000000-0000-4000-8000-0000000000b1";
const OTHER = "00000000-0000-4000-8000-0000000000b2";
const ELSEWHERE = "00000000-0000-4000-8000-0000000000b3";
const PAGE = "00000000-0000-4000-8000-0000000000e1";
const me = profile({ activeOrganizationId: ORGANIZATION_A });
const cache = () => signedInCache(me);

const project = (id: string, name: string): ProjectDTO => ({
  id,
  name,
  logo: { color: "#ff7a45", image: null },
  figures: { boards: 2, people: 3, agents: 0 },
  myAccess: "edit",
  revision: 1,
});

const card = (id: string, name: string): BoardCardDTO => ({
  id,
  name,
  preview: { w: 0, h: 0, nodes: [] },
  previewUrl: null,
  figures: { pages: 1, screens: 0, people: 3 },
  lastChangedAt: "2026-12-06T10:00:00.000Z",
  myAccess: "edit",
  revision: 1,
});

const board: BoardDTO = {
  id: BOARD,
  projectId: POMELO,
  name: "Maquettes app",
  pages: [{ id: PAGE, name: "Maquettes", position: 0, revision: 1 }],
  page: {
    id: PAGE,
    boardId: BOARD,
    name: "Maquettes",
    position: 0,
    nodes: [],
    screens: [],
    far: null,
    revision: 1,
  },
  myAccess: "edit",
  background: null,
  pass: null,
  lastChangedAt: "2026-12-06T10:00:00.000Z",
  revision: 4,
  filesSeal: "files",
  seal: "seal",
};

function api(): ApiCall[] {
  return installApi({
    "GET /api/v1/projects": () => ({
      data: success([project(DOVETAIL, "Dovetail"), project(POMELO, "Pomelo")]),
    }),
    "GET /api/v1/projects/{id}/boards": () => ({
      data: success([card(BOARD, "Maquettes app"), card(OTHER, "Site vitrine")]),
    }),
    "GET /api/v1/recent-boards": () => ({
      data: success([
        { ...card(BOARD, "Maquettes app"), projectId: POMELO, projectName: "Pomelo" },
        { ...card(ELSEWHERE, "Dossier patient"), projectId: DOVETAIL, projectName: "Dovetail" },
      ]),
    }),
    // What the organization's search finds: a board of a project the tree keeps folded.
    "GET /api/v1/boards": (call) => ({
      data: success(
        /dossier/i.test(String(call.params?.q))
          ? [{ id: ELSEWHERE, name: "Dossier patient", projectId: DOVETAIL }]
          : [],
      ),
    }),
    "PATCH /api/v1/boards/{id}": (call) => ({
      data: success({ ...board, ...(call.body as { name: string }), revision: board.revision + 1 }),
    }),
    "DELETE /api/v1/boards/{id}": () => ({ data: null }),
  });
}

const settings = (asked: string[]): BoardAct => ({
  id: "settings",
  label: t("boards.menu.settings"),
  icon: Settings2,
  run: () => asked.push("settings"),
});
const shortcuts = (asked: string[]): BoardAct => ({
  id: "shortcuts",
  label: t("boards.menu.shortcuts"),
  icon: Keyboard,
  run: () => asked.push("shortcuts"),
});

function menu(overrides: Partial<BoardMenuProps> = {}) {
  const asked: string[] = [];
  const props: BoardMenuProps = {
    open: true,
    onOpenChange: (open) => asked.push(open ? "open" : "close"),
    board,
    project: { id: POMELO, name: "Pomelo" },
    organization: { name: "Cod'Hash" },
    logo: () => null,
    leave: (go) => {
      asked.push("leave");
      go();
    },
    acts: [settings(asked), shortcuts(asked)],
    ...overrides,
  };
  return { asked, ...renderWithProviders(<BoardMenu {...props} />, { queryClient: cache() }) };
}

it("BRD-36, BRD-37: another board leaves through the editor's guard, the open board marked", async () => {
  api();
  const { asked, router } = menu();
  // The board's own project opens unfolded, its boards read once.
  const current = await screen.findByRole("button", { name: "Maquettes app" });
  expect(current.getAttribute("aria-current")).toBe("page");
  await userEvent.click(screen.getByRole("button", { name: "Site vitrine" }));
  expect(asked).toEqual(["leave"]);
  expect(router.filter((call) => call.method === "push").map((call) => call.href)).toEqual([
    expect.stringContaining(OTHER),
  ]);
  // The open board asks for nothing: it is where the person is.
  await userEvent.click(current);
  expect(asked).toEqual(["leave"]);
});

it("BRD-49: the boards last changed come first, the one open left out, and open as any other", async () => {
  api();
  const { asked, router } = menu();
  const recent = await screen.findByRole("region", { name: t("boards.menu.recent") });
  expect(within(recent).getAllByRole("button")).toHaveLength(1);
  await userEvent.click(within(recent).getByRole("button", { name: /Dossier patient/ }));
  expect(asked).toEqual(["leave"]);
  expect(router.at(-1)?.href).toContain(ELSEWHERE);
});

it("BRD-35: what is seldom changed stands behind one press, the keyboard led there and back", async () => {
  api();
  menu();
  const preferences = await screen.findByRole("button", { name: t("boards.menu.preferences") });
  expect(screen.queryByRole("button", { name: t("boards.menu.shortcuts") })).toBeNull();
  await userEvent.click(preferences);
  expect(screen.getByRole("button", { name: t("boards.menu.shortcuts") })).not.toBeNull();
  expect(screen.getByRole("button", { name: t("boards.menu.signOut") })).not.toBeNull();
  const back = screen.getByRole("button", { name: t("boards.menu.boards") });
  expect(document.activeElement).toBe(back);
  await userEvent.click(back);
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: t("boards.menu.preferences") }),
  );
});

it("BRD-45: words search every board of the organization in one request once the typing pauses, a folded project's board found and opened", async () => {
  const calls = api();
  const { asked, router } = menu();
  await userEvent.type(screen.getByLabelText(t("boards.menu.search")), "dossier");
  const found = await screen.findByRole("button", { name: "Dossier patient" });
  // Over the boards, the organization they are of.
  expect(
    screen.getByRole("heading", {
      name: t("boards.menu.boardsOf", { organization: "Cod'Hash" }),
    }),
  ).not.toBeNull();
  // Under its project, which the tree kept folded: no project's boards were read for it.
  expect(screen.getByText("Dovetail")).not.toBeNull();
  const searches = kept(calls).filter((call) => call.route === "GET /api/v1/boards");
  expect(searches).toHaveLength(1);
  expect(searches[0]?.params).toEqual({ q: "dossier" });
  expect(
    kept(calls).filter((call) => call.route === "GET /api/v1/projects/{id}/boards"),
  ).toHaveLength(1);
  await userEvent.click(found);
  expect(asked).toEqual(["leave"]);
  expect(router.at(-1)?.href).toContain(ELSEWHERE);
  // Words that find nothing say so, naming the organization searched.
  await userEvent.clear(screen.getByLabelText(t("boards.menu.search")));
  await userEvent.type(screen.getByLabelText(t("boards.menu.search")), "rien");
  expect(
    await screen.findByText(t("boards.menu.noneFoundIn", { organization: "Cod'Hash" })),
  ).not.toBeNull();
});

it("BRD-45: a guest's panel names no organization over its boards", async () => {
  api();
  menu({ organization: null });
  await userEvent.type(await screen.findByLabelText(t("boards.menu.search")), "dossier");
  expect(await screen.findByRole("heading", { name: t("boards.menu.boards") })).not.toBeNull();
});

it("BRD-09: a phone's panel holds what needs no canvas: no ground, no cursors", async () => {
  api();
  menu({ phone: true, acts: [settings([])] });
  expect(await screen.findByRole("button", { name: "Maquettes app" })).not.toBeNull();
  expect(screen.getByRole("button", { name: t("boards.menu.settings") })).not.toBeNull();
  await userEvent.click(screen.getByRole("button", { name: t("boards.menu.preferences") }));
  expect(screen.queryByRole("button", { name: t("boards.menu.ground.dots") })).toBeNull();
  expect(screen.queryByRole("switch", { name: t("boards.menu.cursors") })).toBeNull();
});

it("BRD-38: the canvas's ground, one of three, and the others' cursors are kept as they are chosen", async () => {
  api();
  useBoardPreferences.getState().reset();
  menu();
  await userEvent.click(await screen.findByRole("button", { name: t("boards.menu.preferences") }));
  await userEvent.click(screen.getByRole("button", { name: t("boards.menu.ground.dots") }));
  await userEvent.click(screen.getByRole("switch", { name: t("boards.menu.cursors") }));
  expect(useBoardPreferences.getState()).toMatchObject({ ground: "dots", cursors: false });
  await userEvent.click(screen.getByRole("button", { name: t("boards.menu.ground.grid") }));
  expect(useBoardPreferences.getState().ground).toBe("grid");
  useBoardPreferences.getState().reset();
});

it("BRD-62: the loops of the animated screens stop from the menu", async () => {
  api();
  useBoardPreferences.getState().reset();
  const name = t("boards.menu.loops");
  menu();
  await userEvent.click(await screen.findByRole("button", { name: t("boards.menu.preferences") }));
  const loops = screen.getByRole("switch", { name });
  expect(loops.getAttribute("aria-checked")).toBe("true");
  await userEvent.click(loops);
  expect(loops.getAttribute("aria-checked")).toBe("false");
  expect(useBoardPreferences.getState().loops).toBe(false);
});

it("BRD-40 to BRD-43: each entry closes the panel before its act, and the bar's own export and share are not said twice", async () => {
  api();
  const { asked } = menu();
  await userEvent.click(await screen.findByRole("button", { name: t("boards.menu.settings") }));
  await waitFor(() => expect(asked).toEqual(["close", "settings"]));
  expect(screen.queryByRole("button", { name: /^(Export|Share)$/ })).toBeNull();
});

it("BRD-42: the board is renamed against the revision read, and deleted only once confirmed", async () => {
  const calls = api();
  let deleted = 0;
  renderWithProviders(
    <BoardSettings open onOpenChange={() => {}} board={board} onDeleted={() => deleted++} />,
    { queryClient: cache() },
  );
  const name = await screen.findByLabelText(t("boards.settings.name"));
  await userEvent.clear(name);
  await userEvent.type(name, "Maquettes v2");
  await userEvent.click(screen.getByRole("button", { name: t("boards.settings.save") }));
  await waitFor(() =>
    expect(calls.some((call) => call.route === "PATCH /api/v1/boards/{id}")).toBe(true),
  );
  const patch = calls.find((call) => call.route === "PATCH /api/v1/boards/{id}");
  expect(patch?.body).toEqual({ name: "Maquettes v2" });
  const ifMatch = Object.entries(patch?.headers ?? {}).find(
    ([header]) => header.toLowerCase() === "if-match",
  );
  expect(ifMatch?.[1]).toBe('"4"');

  await userEvent.click(screen.getByRole("button", { name: t("boards.settings.delete") }));
  expect(calls.some((call) => call.route === "DELETE /api/v1/boards/{id}")).toBe(false);
  const question = await screen.findByRole("alertdialog");
  await userEvent.click(
    within(question).getByRole("button", { name: t("boards.settings.delete") }),
  );
  await waitFor(() => expect(deleted).toBe(1));
  expect(calls.some((call) => call.route === "DELETE /api/v1/boards/{id}")).toBe(true);
});
