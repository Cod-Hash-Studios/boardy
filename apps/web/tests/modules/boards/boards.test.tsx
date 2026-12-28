import { expect, it } from "bun:test";
import { MAX_ZOOM } from "@app/canvas/render/camera";
import type { SharesDTO } from "@app/types/modules/access/dto";
import { ACCESS_NOTIFICATION_TYPES, shareInviteOf } from "@app/types/modules/access/notifications";
import type { BoardCardDTO, BoardDTO } from "@app/types/modules/boards/dto";
import { aVersion } from "@app/types/modules/versions/testing";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { UnsavedChanges } from "@/components/unsaved-changes";
import { ShareDialog } from "@/modules/access/components/share-dialog";
import { BoardEditor } from "@/modules/boards/components/board-editor";
import { LeaveQuestion } from "@/modules/boards/components/board-leave";
import { BoardPhone } from "@/modules/boards/components/board-phone";
import {
  BoardsSearch,
  NewBoardButton,
  ProjectBoards,
  ProjectBoardsScope,
} from "@/modules/boards/components/project-boards";
import { clearHistories, historyOf, RecordingStore } from "@/modules/boards/engine/history";
import { MemoryPageStore } from "@/modules/boards/engine/memory-page-store";
import { emptySnapshot } from "@/modules/boards/engine/page-store";
import { useBoardView } from "@/stores/board-view";
import { installApi, kept, success } from "../../helpers/api";
import { answerFetch } from "../../helpers/fetch";
import { fullOrganization, ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { asWritten, messageOf, renderWithProviders } from "../../helpers/render";

/** The grid under its search and its creation, as the project's page lays them in its header. */
function Boards({ canCreate }: { canCreate: boolean }) {
  return (
    <ProjectBoardsScope projectId={PROJECT} canCreate={canCreate}>
      <header>
        <BoardsSearch />
        <NewBoardButton />
      </header>
      <ProjectBoards />
    </ProjectBoardsScope>
  );
}

const t = messageOf();
const PROJECT = "00000000-0000-4000-8000-0000000000c1";
const BOARD = "00000000-0000-4000-8000-0000000000b1";
const PAGE = "00000000-0000-4000-8000-0000000000e1";
const me = profile({ activeOrganizationId: ORGANIZATION_A });
const cache = () => signedInCache(me);

const card = (
  name: string,
  id = BOARD,
  nodes: BoardCardDTO["preview"]["nodes"] = [],
  screens = 0,
): BoardCardDTO => ({
  id,
  name,
  preview: { w: nodes.length ? 1000 : 0, h: nodes.length ? 600 : 0, nodes },
  previewUrl: null,
  figures: { pages: 3, screens, people: 2 },
  lastChangedAt: "2026-12-06T10:00:00.000Z",
  myAccess: "edit",
  revision: 1,
});

const board = (overrides: Partial<BoardDTO> = {}): BoardDTO => ({
  id: BOARD,
  projectId: PROJECT,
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
  revision: 1,
  filesSeal: "files",
  seal: "seal",
  ...overrides,
});

function asOwner() {
  answerFetch(async (input) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname.endsWith("/get-full-organization"))
      return Response.json(fullOrganization(ORGANIZATION_A, "Cod'Hash", me));
    return Response.json({ message: "Not found" }, { status: 404 });
  });
}

function api(boards: BoardCardDTO[]) {
  return installApi({
    "GET /api/v1/projects/{id}/boards": (call) => {
      const q = JSON.stringify(call.params ?? {}).match(/"q":"([^"]*)"/)?.[1] ?? "";
      return {
        data: success(boards.filter((b) => b.name.toLowerCase().includes(q.toLowerCase()))),
      };
    },
    "POST /api/v1/projects/{id}/boards": (call) => ({
      data: success(board({ name: (call.body as { name: string }).name })),
    }),
  });
}

it("PRJ-08: a card per board, its name, its last change, opening the board", async () => {
  asOwner();
  api([
    card("Maquettes app", BOARD, [
      { id: PAGE, kind: "zone", depth: 0, x: 0, y: 0, w: 1000, h: 600, color: null },
      { id: PROJECT, kind: "section", depth: 1, x: 40, y: 60, w: 400, h: 300, color: null },
    ]),
    card("Site vitrine", "00000000-0000-4000-8000-0000000000b2"),
  ]);
  renderWithProviders(<Boards canCreate />, { queryClient: cache() });
  const grid = await screen.findByRole("list");
  const links = within(grid).getAllByRole("link");
  expect(
    links.map(
      (link) =>
        link.textContent?.includes("Maquettes app") || link.textContent?.includes("Site vitrine"),
    ),
  ).toEqual([true, true]);
  expect(links[0]?.getAttribute("href")).toContain(BOARD);
  // The preview draws the first page as it lies, the zone in its tint; an empty board, an empty card.
  const drawn = within(grid).getByRole("img", {
    name: t("boards.grid.preview", { name: "Maquettes app" }),
  });
  expect([...drawn.querySelectorAll("rect")].map((r) => r.getAttribute("width"))).toEqual([
    "1000",
    "400",
  ]);
  // A zone with no colour of its own wears the board's first level's grey.
  expect(drawn.querySelector("rect")?.getAttribute("fill")).toBe("var(--board-level-1)");
  const empty = within(grid).getByRole("img", {
    name: t("boards.grid.previewEmpty", { name: "Site vitrine" }),
  });
  expect(empty.querySelectorAll("rect")).toHaveLength(0);
});

it("PRJ-08: a board whose screens are not drawn yet says so, never that it is empty", async () => {
  asOwner();
  api([card("Maquettes app", BOARD, [], 3)]);
  renderWithProviders(<Boards canCreate />, { queryClient: cache() });
  const cover = await screen.findByRole("img", {
    name: t("boards.grid.preview", { name: "Maquettes app" }),
  });
  expect(cover.textContent).toBe(t("boards.grid.noPreviewYet"));
});

it("PRJ-08: the screens last written stand on the card, a phone's beside a computer's", async () => {
  asOwner();
  const [site, app] = [
    { url: "https://screens.test/site.webp", w: 1440, h: 900 },
    { url: "https://screens.test/app.webp", w: 390, h: 844 },
  ];
  api([{ ...card("Maquettes app", BOARD, [], 2), covers: [app, site] }]);
  renderWithProviders(<Boards canCreate />, { queryClient: cache() });
  const cover = await screen.findByRole("img", {
    name: t("boards.grid.preview", { name: "Maquettes app" }),
  });
  // The phone over the page, whichever was written last.
  expect([...cover.querySelectorAll("img")].map((picture) => picture.src)).toEqual([
    site.url,
    app.url,
  ]);
  const said = screen.getByRole("link", { name: /Maquettes app/ }).textContent;
  expect(said).toContain(t("boards.grid.screens", { count: 2 }));
});

it("PRJ-05: the search is read from ?q=, and none found says so", async () => {
  asOwner();
  api([card("Maquettes app")]);
  renderWithProviders(<Boards canCreate />, {
    queryClient: cache(),
    search: "q=vitrine",
  });
  expect(
    await screen.findByText(t("boards.grid.noneFound", { q: "vitrine" }), asWritten),
  ).toBeTruthy();
  expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("vitrine");
});

it("PRJ-05: the boards left are those typed, with nothing asked of the API, and the address follows", async () => {
  asOwner();
  const calls = api([
    card("Maquettes app"),
    card("Écrans vitrine", "00000000-0000-4000-8000-0000000000b2"),
  ]);
  const { router } = renderWithProviders(<Boards canCreate />, { queryClient: cache() });
  const search = await screen.findByRole("searchbox");
  await screen.findByText("Maquettes app");
  const asked = kept(calls).length;
  await userEvent.type(search, "ecrans");
  expect(screen.queryByText("Maquettes app")).toBeNull();
  expect(screen.queryByText("Écrans vitrine")).not.toBeNull();
  await waitFor(() => expect(window.location.search).toBe("?q=ecrans"));
  expect(kept(calls)).toHaveLength(asked);
  expect(router).toEqual([]);
});

it("PRJ-04: a project with no board offers its name inline, and Enter makes the board and opens it", async () => {
  asOwner();
  const calls = api([]);
  const { router } = renderWithProviders(<Boards canCreate />, {
    queryClient: cache(),
  });
  expect(await screen.findByRole("heading", { name: t("boards.grid.emptyTitle") })).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
  await userEvent.type(screen.getByLabelText(t("boards.grid.nameLabel")), "Maquettes app{Enter}");
  await waitFor(() =>
    expect(router.some((call) => call.method === "push" && call.href?.includes(BOARD))).toBe(true),
  );
  expect(calls.find((call) => call.route === "POST /api/v1/projects/{id}/boards")?.body).toEqual({
    name: "Maquettes app",
  });
});

it("PRJ-04: Nouveau tableau opens the field in a dialog of its own, as a project is made", async () => {
  asOwner();
  api([card("Maquettes app")]);
  renderWithProviders(<Boards canCreate />, { queryClient: cache() });
  await userEvent.click(await screen.findByRole("button", { name: t("boards.grid.newBoard") }));
  const dialog = await screen.findByRole("dialog", { name: t("boards.grid.newBoard") });
  await waitFor(() =>
    expect(document.activeElement).toBe(within(dialog).getByLabelText(t("boards.grid.nameLabel"))),
  );
});

it("PRJ-06: who may not edit the project sees neither Nouveau tableau nor the field", async () => {
  asOwner();
  api([]);
  renderWithProviders(<Boards canCreate={false} />, {
    queryClient: cache(),
  });
  expect(await screen.findByText(t("boards.grid.emptyWaiting"))).toBeTruthy();
  expect(screen.queryByRole("button", { name: t("boards.grid.newBoard") })).toBeNull();
  expect(screen.queryByLabelText(t("boards.grid.nameLabel"))).toBeNull();
});

/** The board read by who may arrange it, unless `more` says otherwise. */
function answersBoard(more?: Parameters<typeof board>[0]) {
  asOwner();
  installApi({ "GET /api/v1/boards/{id}": () => ({ data: success(board(more)) }) });
}

const openEditor = (
  queryClient = cache(),
  more: Partial<ComponentProps<typeof BoardEditor>> = {},
) =>
  renderWithProviders(
    <BoardEditor
      boardId={BOARD}
      pageId={undefined}
      project={{ id: PROJECT, name: "Pomelo" }}
      share={() => null}
      logo={() => null}
      {...more}
    />,
    { queryClient },
  );

it("BRD-09: a viewer's board offers no tool, and says it is read only", async () => {
  answersBoard({ myAccess: "view" });
  openEditor();
  expect(await screen.findByText(t("boards.board.readOnly"))).toBeTruthy();
  expect(screen.queryByRole("toolbar", { name: t("boards.board.tools.label") })).toBeNull();
  expect(screen.queryByRole("button", { name: t("boards.board.newPage") })).toBeNull();
});

it("BRD-01, BRD-02: an editor's board offers its tools and Nouvelle page, and says its empty page", async () => {
  answersBoard();
  openEditor();
  const tools = await screen.findByRole("toolbar", { name: t("boards.board.tools.label") });
  expect(
    within(tools)
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label")),
  ).toEqual(
    [
      "select",
      "hand",
      "section",
      "rectangle",
      "ellipse",
      "diamond",
      "line",
      "arrow",
      "pencil",
      "text",
      "lasso",
      "eraser",
      "sticky",
      "tag",
      "image",
    ].map((tool) => t(`boards.board.tools.${tool}`)),
  );
  // The library's stands beside the layers', out of the tools.
  expect(screen.queryAllByRole("button", { name: t("boards.board.library.title") })).toHaveLength(
    1,
  );
  expect(screen.queryAllByRole("button", { name: t("boards.board.newPage") })).toHaveLength(1);
  expect(screen.queryAllByText(t("boards.board.emptyPage.title"))).toHaveLength(1);
  // The save state is always there, discreet, as the artboard draws it: at rest, all is saved.
  expect(screen.queryByText(t("boards.board.save.upToDate"))).not.toBeNull();
});

it("BRD-10: a board archived while it is open says so and is read no more; an API out of reach leaves it there", async () => {
  asOwner();
  const refused = (code: "SERVICE_UNAVAILABLE" | "BOARD_NOT_FOUND", status: number) => ({
    error: { code, status, message: code, retryAfterSeconds: 60 },
  });
  let refusal: ReturnType<typeof refused> | null = null;
  const calls = installApi({
    "GET /api/v1/boards/{id}": () => refusal ?? { data: success(board()) },
  });
  const reads = () => calls.filter((call) => call.route === "GET /api/v1/boards/{id}").length;
  const queryClient = cache();
  openEditor(queryClient);
  const label = { name: t("boards.board.tools.label") };
  await screen.findByRole("toolbar", label);
  const heard = () => act(() => queryClient.invalidateQueries());
  const before = reads();
  refusal = refused("SERVICE_UNAVAILABLE", 503);
  await heard();
  expect(reads()).toBe(before + 1);
  expect(screen.queryByRole("toolbar", label)).not.toBeNull();
  refusal = refused("BOARD_NOT_FOUND", 404);
  await heard();
  expect(await screen.findByText(t("boards.board.gone.title"))).toBeTruthy();
  expect(screen.queryByRole("toolbar", label)).toBeNull();
  expect(screen.queryByText(t("boards.board.save.upToDate"))).toBeNull();
  await heard();
  expect(reads()).toBe(before + 2);
});

it("the leave question loads with the board, before any leaving: offline, a failed save's question is never lost", async () => {
  answersBoard();
  openEditor();
  await screen.findByRole("toolbar", { name: t("boards.board.tools.label") });
  await waitFor(() => expect(LeaveQuestion.loaded()).toBe(true));
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

it("HIS-02: what is typed in a panel and not saved is asked about before a version, or the code, takes its place", async () => {
  const user = userEvent.setup();
  asOwner();
  installApi({
    "GET /api/v1/boards/{id}": () => ({ data: success(board()) }),
    "GET /api/v1/boards/{id}/versions": () => ({
      data: success([aVersion({ name: "Ce matin", kind: "named" })]),
    }),
  });
  const left: string[] = [];
  openEditor(cache(), {
    design: {
      components: () => null,
      component: () => null,
      kit: () => null,
      settings: () => null,
      tokens: () => (
        <>
          <p>Une valeur tapée</p>
          <UnsavedChanges when />
        </>
      ),
      code: () => left.push("code"),
    },
  });
  const keep = async () => {
    const question = within(await screen.findByRole("alertdialog"));
    await user.click(question.getByRole("button", { name: t("common.unsaved.keep") }));
    await waitFor(() => expect(screen.queryAllByRole("alertdialog")).toHaveLength(0));
  };
  await user.click(await screen.findByRole("button", { name: t("boards.board.layers.open") }));
  // Loaded as it is first opened: until then nothing is typed.
  await screen.findByText("Une valeur tapée");
  const more = async (name: string) => {
    await user.click(screen.getByRole("button", { name: t("boards.board.more") }));
    await user.click(await screen.findByRole("menuitem", { name }));
  };
  await more(t("boards.board.code"));
  await keep();
  expect(left).toEqual([]);
  await more(t("boards.board.versions.open"));
  await user.click(await screen.findByRole("button", { name: /Ce matin/ }));
  await keep();
  expect(screen.queryAllByRole("toolbar", { name: t("boards.board.tools.label") })).toHaveLength(1);
});

it("BRD-27: “Undo” and “Redo” sit in the bar, greyed until a gesture, the shortcut in their tooltip", async () => {
  answersBoard();
  clearHistories();
  openEditor();
  const undo = await screen.findByRole("button", { name: t("boards.board.undo") });
  const redo = screen.getByRole("button", { name: t("boards.board.redo") });
  const greyed = (button: HTMLElement) => button.hasAttribute("data-disabled");
  expect(greyed(undo)).toBe(true);
  expect(greyed(redo)).toBe(true);
  expect(undo.getAttribute("aria-keyshortcuts")).toMatch(/^(Meta|Control)\+Z$/);
  // A gesture on the page: its history, the one the canvas writes through, holds it.
  const page = new MemoryPageStore(emptySnapshot(PAGE));
  const recorded = new RecordingStore(page, historyOf(BOARD, PAGE));
  act(() => {
    recorded.apply([
      {
        type: "node.create",
        node: {
          id: "00000000-0000-4000-8000-0000000000a1",
          kind: "zone",
          parentId: null,
          name: "Parcours",
          x: 0,
          y: 0,
          w: 100,
          h: 100,
          object: null,
        },
      },
    ]);
  });
  await waitFor(() => expect(greyed(undo)).toBe(false));
  expect(greyed(redo)).toBe(true);
});

it("BRD-27: a viewer has neither “Undo” nor “Redo”", async () => {
  answersBoard({ myAccess: "view" });
  openEditor();
  expect(await screen.findByText(t("boards.board.readOnly"))).toBeTruthy();
  expect(screen.queryByRole("button", { name: t("boards.board.undo") })).toBeNull();
  expect(screen.queryByRole("button", { name: t("boards.board.redo") })).toBeNull();
});

it("SHR-02: from a board, the sheet shares the board alone, or its whole project", async () => {
  asOwner();
  const none: SharesDTO = { members: { count: 3 }, guests: [] };
  const calls = installApi({
    "GET /api/v1/boards/{id}/shares": () => ({ data: success(none) }),
    "GET /api/v1/projects/{id}/shares": () => ({ data: success(none) }),
  });
  renderWithProviders(
    <ShareDialog
      open
      onOpenChange={() => {}}
      target={{ kind: "board", id: BOARD, name: "Maquettes app" }}
      project={{ kind: "project", id: PROJECT, name: "Pomelo" }}
      mine="edit"
      canInvite
      organizationName="Cod'Hash"
    />,
    { queryClient: cache() },
  );
  expect(
    await screen.findByRole("heading", {
      name: t("access.share.title", { name: "Maquettes app" }),
    }),
  ).toBeTruthy();
  await waitFor(() =>
    expect(calls.some((call) => call.route === "GET /api/v1/boards/{id}/shares")).toBe(true),
  );
  // SHR-06: the link is the one of what is shared, whatever page the sheet stands on.
  const link = async () => {
    await userEvent.click(screen.getByRole("button", { name: t("access.share.copyLink") }));
    return new URL(await navigator.clipboard.readText()).pathname;
  };
  expect(screen.queryAllByText(t("access.share.link.board"))).toHaveLength(1);
  expect(await link()).toBe(`/boards/${BOARD}`);
  await userEvent.click(screen.getByRole("button", { name: t("access.share.scope.project") }));
  expect(
    await screen.findByRole("heading", { name: t("access.share.title", { name: "Pomelo" }) }),
  ).toBeTruthy();
  await waitFor(() =>
    expect(calls.some((call) => call.route === "GET /api/v1/projects/{id}/shares")).toBe(true),
  );
  expect(screen.queryAllByText(t("access.share.link.project"))).toHaveLength(1);
  expect(await link()).toBe(`/projects/${PROJECT}`);
});

it("SHR-14: opened from a request, the sheet holds who asked, to change the board: one press shares it", async () => {
  asOwner();
  const person = { name: null, email: "camille@test.dev", initials: "C" };
  const target = { kind: "board" as const, id: BOARD, name: "Maquettes app" };
  const calls = installApi({
    "GET /api/v1/boards/{id}/shares": () => ({
      data: success({ members: { count: 3 }, guests: [] }),
    }),
    "POST /api/v1/shares": () => ({
      data: success({
        id: PROJECT,
        target,
        person,
        access: "edit",
        pending: true,
        addsNothing: false,
        revision: 1,
      }),
    }),
  });
  const asked = { boardId: BOARD, person: "Camille", email: person.email, board: target.name };
  const link = new URL(ACCESS_NOTIFICATION_TYPES.edit_request.link(asked), "http://localhost");
  renderWithProviders(
    <ShareDialog
      open
      onOpenChange={() => {}}
      target={target}
      mine="edit"
      canInvite
      organizationName="Cod'Hash"
      invite={shareInviteOf(link.searchParams.get("share") ?? undefined) ?? ""}
    />,
    { queryClient: cache() },
  );
  await userEvent.click(await screen.findByRole("button", { name: t("access.share.invite") }));
  await waitFor(() =>
    expect(calls.find((call) => call.route === "POST /api/v1/shares")?.body).toEqual({
      target: { kind: "board", id: BOARD },
      email: "camille@test.dev",
      access: "edit",
    }),
  );
});

const node = (
  id: number,
  kind: "zone" | "section",
  parentId: number | null,
  depth: number,
  name: string,
  x: number,
  y: number,
): BoardDTO["page"]["nodes"][number] => ({
  id: `00000000-0000-4000-8000-0000000001${String(id).padStart(2, "0")}`,
  kind,
  parentId:
    parentId === null
      ? null
      : `00000000-0000-4000-8000-0000000001${String(parentId).padStart(2, "0")}`,
  depth,
  name,
  x,
  y,
  w: 100,
  h: 100,
  object: null,
  revision: 1,
  color: null,
});

const screenIn = (id: number, parentId: number, title: string, x: number) => ({
  id: `00000000-0000-4000-8000-0000000002${String(id).padStart(2, "0")}`,
  parentId: `00000000-0000-4000-8000-0000000001${String(parentId).padStart(2, "0")}`,
  title,
  x,
  y: 0,
  w: 40,
  h: 80,
  frameH: 80,
  drawnWarnings: [],
  faults: [],
  stillUrl: null,
  thumbUrl: null,
  largeUrl: null,
  sharpUrl: null,
  far: null,
  path: `${title}.html`,
  url: `https://screens.test/${id}.html`,
  imageUrl: null,
  clipUrl: null,
  imageAt: null,
  imageW: null,
  version: 1,
  writtenAt: "2026-12-07T10:00:00.000Z",
  writtenByAgent: false,
  revision: 1,
});

it("BRD-09: on a phone, the board is a list to read: zones in reading order, their sections nested, screens named", () => {
  const page = {
    ...board().page,
    nodes: [
      node(2, "zone", null, 0, "Jeu", 0, 2000),
      node(1, "zone", null, 0, "Onboarding", 0, 0),
      node(4, "section", 1, 1, "Inscription", 500, 0),
      node(3, "section", 1, 1, "Bienvenue", 0, 0),
      node(5, "section", 4, 2, "Profil", 500, 100),
    ],
    screens: [screenIn(2, 3, "Écran B", 300), screenIn(1, 3, "Écran A", 0)],
  };
  renderWithProviders(
    <BoardPhone
      board={board({ page })}
      project={{ id: PROJECT, name: "Pomelo" }}
      menuOpen={false}
      onMenu={() => {}}
      onLibrary={() => {}}
    />,
  );
  // The zones, then each one's sections, in reading order.
  const list = screen.getByRole("heading", { level: 1 }).closest(".min-h-dvh");
  if (!(list instanceof HTMLElement)) throw new Error("no board");
  const regions = within(list)
    .getAllByRole("region")
    .map((r) => r.getAttribute("aria-label"));
  expect(regions).toEqual(["Onboarding", "Bienvenue", "Inscription", "Profil", "Jeu"]);
  // A nested section stands inside its parent.
  const inscription = screen.getByRole("region", { name: "Inscription" });
  expect(
    within(inscription)
      .getAllByRole("region")
      .map((r) => r.getAttribute("aria-label")),
  ).toEqual(["Profil"]);
  // Screens two by two, named above, left to right.
  const bienvenue = screen.getByRole("region", { name: "Bienvenue" });
  expect(
    within(bienvenue)
      .getAllByRole("listitem")
      .map((li) => li.textContent),
  ).toEqual(["Écran A", "Écran B"]);
  // A section with nothing in it says so; one holding a section does not.
  expect(
    within(screen.getByRole("region", { name: "Profil" })).queryAllByText(
      t("boards.board.phone.emptySection"),
    ),
  ).toHaveLength(1);
  expect(within(inscription).queryAllByText(t("boards.board.phone.emptySection"))).toHaveLength(1);
  // Its bar: the board over its project and page, no tool, no canvas.
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Maquettes app");
  expect(
    screen.queryAllByText(t("boards.board.phone.where", { project: "Pomelo", page: "Maquettes" })),
  ).toHaveLength(1);
  expect(screen.queryByRole("toolbar")).toBeNull();
  expect(document.querySelector("[data-board-canvas]")).toBeNull();
});

it("the bar's zoom is the view's: its place kept and nothing said before the canvas sets one, a kept camera's from the first frame", async () => {
  answersBoard();
  const zoom = () => screen.queryByRole("button", { name: /^Zoom / });
  /** The zoom's slot in the bar, and the place it holds among the bar's items. */
  const slot = () => {
    const found = document.querySelector<HTMLElement>("[data-board-zoom]");
    if (!found?.parentElement) throw new Error("the bar has no zoom slot");
    return { found, at: [...found.parentElement.children].indexOf(found) };
  };
  useBoardView.getState().reset();
  const first = openEditor();
  await screen.findByRole("toolbar", { name: t("boards.board.tools.label") });
  expect(zoom()).toBeNull();
  const before = slot();
  // Its width kept, nothing shown and nothing said: no false value, to the eye or to a reader.
  expect(before.found.getAttribute("aria-hidden")).toBe("true");
  expect(before.found.className).toContain("invisible");
  first.unmount();
  useBoardView.getState().setCamera(PAGE, { x: 0, y: 0, zoom: 0.25 });
  openEditor();
  await screen.findByRole("toolbar", { name: t("boards.board.tools.label") });
  expect(zoom()?.textContent).toMatch(/^25\s?%$/);
  const after = slot();
  expect(after.found).toBe(zoom() as HTMLElement);
  expect(after.at).toBe(before.at);
  useBoardView.getState().reset();
});

it("the bar's zoom keeps one width at every zoom, its widest the renderer's bound, its figures tabular", async () => {
  answersBoard();
  const fixed = (element: HTMLElement) => {
    const classes = element.className.split(/\s+/);
    expect(classes).toContain(ZOOM_WIDTH);
    expect(classes).toContain("tabular-nums");
    expect(classes).toContain("justify-center");
  };
  const editor = async () => {
    const shown = openEditor();
    await screen.findByRole("toolbar", { name: t("boards.board.tools.label") });
    return shown;
  };
  useBoardView.getState().reset();
  const reserved = await editor();
  fixed(document.querySelector<HTMLElement>("[data-board-zoom]") as HTMLElement);
  reserved.unmount();
  for (const [zoom, written] of [
    [0.03, /^3\s?%$/],
    [1, /^100\s?%$/],
    [MAX_ZOOM, /^3,000%$/],
  ] as const) {
    useBoardView.getState().setCamera(PAGE, { x: 0, y: 0, zoom });
    const shown = await editor();
    const button = screen.getByRole("button", { name: /^Zoom / });
    expect(button.textContent).toMatch(written);
    fixed(button);
    shown.unmount();
  }
  useBoardView.getState().reset();
});

/** The zoom label's one width: its widest value, “3,000%”, in the bar's small button type. */
const ZOOM_WIDTH = "w-20";
