import { expect, it } from "bun:test";
import type {
  BoardNodeDTO,
  PageDTO,
  PublicationDTO,
  ScreenPlaceDTO,
} from "@app/types/modules/boards/dto";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Publications } from "@/modules/boards/components/publications";
import { useBoardView } from "@/stores/board-view";
import { type ApiAnswers, installApi, success } from "../../helpers/api";
import { ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const BOARD = "00000000-0000-4000-8000-0000000000b1";
const PAGE = "00000000-0000-4000-8000-0000000000e1";

const page: PageDTO = {
  id: PAGE,
  boardId: BOARD,
  name: "Parcours",
  position: 0,
  nodes: [],
  screens: [],
  far: null,
  revision: 1,
};

const published = (over: Partial<PublicationDTO> = {}): PublicationDTO => ({
  id: "00000000-0000-4000-8000-0000000000f1",
  name: "Achat",
  token: "a-token",
  pageId: PAGE,
  pageName: "Parcours",
  sectionId: null,
  sectionName: null,
  startScreenId: null,
  device: "phone",
  open: true,
  createdAt: "2026-12-24T10:00:00.000Z",
  ...over,
});

const LIST = "GET /api/v1/boards/{id}/publications";

function show(routes: ApiAnswers, shown = page) {
  const calls = installApi(routes);
  renderWithProviders(<Publications boardId={BOARD} page={shown} />, {
    queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })),
  });
  return calls;
}

it("BRD-70: each published prototype says what it shows and its format, and opens at its own address", async () => {
  show({
    [LIST]: () => ({
      data: success([
        published(),
        published({
          id: "00000000-0000-4000-8000-0000000000f2",
          name: "Profil",
          sectionId: "00000000-0000-4000-8000-0000000000d1",
          sectionName: "Compte",
          open: false,
        }),
      ]),
    }),
  });
  const [open, closed] = await screen.findAllByRole("listitem");
  if (!open || !closed) throw new Error("two rows");
  expect(open.textContent).toContain("Parcours en entier · Téléphone");
  expect(
    within(open)
      .getByRole("link", { name: t("boards.publications.open", { name: "Achat" }) })
      .getAttribute("href"),
  ).toBe("/fr/p/a-token");
  // What it shows is in the archives: said, and no address offered that opens nothing.
  expect(closed.textContent).toContain(t("boards.publications.closed"));
  expect(within(closed).queryByRole("link")).toBeNull();
});

it("BRD-70: with none, says what publishing does, and publishes the open page from the same window", async () => {
  const list: PublicationDTO[] = [];
  const calls = show({
    [LIST]: () => ({ data: success([...list]) }),
    "POST /api/v1/boards/{id}/publications": () => {
      list.push(published());
      return { data: success(published()) };
    },
  });
  expect(await screen.findByText(t("boards.publications.empty"))).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: t("boards.publications.publish") }));
  await userEvent.type(
    screen.getByRole("textbox", { name: t("boards.publications.form.name") }),
    "Achat",
  );
  await userEvent.click(screen.getByRole("button", { name: t("boards.publications.form.submit") }));
  expect(await screen.findByRole("listitem")).toBeTruthy();
  expect(calls.find((call) => call.route.startsWith("POST"))?.body).toEqual({
    name: "Achat",
    pageId: PAGE,
    sectionId: null,
    startScreenId: null,
    device: "auto",
  });
  await waitFor(() =>
    expect(screen.queryByRole("textbox", { name: t("boards.publications.form.name") })).toBeNull(),
  );
});

it("BRD-70: opened with a section selected, publishes that one, told from the others of its name by what holds it", async () => {
  const node = (id: string, name: string, parentId: string | null, y: number) =>
    ({ id, name, parentId, kind: "section", x: 0, y }) as BoardNodeDTO;
  const nodes = [
    node("web", "Web", null, 0),
    node("app", "App", null, 100),
    node("web-home", "Accueil", "web", 0),
    node("app-home", "Accueil", "app", 100),
    node("app-notes", "Notes", "app", 200),
  ];
  const screens = ["web-home", "app-home"].map(
    (parentId) => ({ id: `in-${parentId}`, title: "Écran", parentId }) as ScreenPlaceDTO,
  );
  useBoardView.setState({ selection: ["app-home"] });
  try {
    show({ [LIST]: () => ({ data: success([]) }) }, { ...page, nodes, screens });
    await userEvent.click(
      await screen.findByRole("button", { name: t("boards.publications.publish") }),
    );
    const what = screen.getByRole("combobox", { name: t("boards.publications.form.what") });
    expect(what.textContent).toBe("App › Accueil");
    await userEvent.click(what);
    // As one reads them on the page, and never one that holds no screen.
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
      t("boards.publications.form.wholePage", { name: "Parcours" }),
      "Web",
      "Web › Accueil",
      "App",
      "App › Accueil",
    ]);
  } finally {
    useBoardView.getState().reset();
  }
});

it("BRD-70: a list that could not be read says so, never that there is none", async () => {
  show({ [LIST]: () => ({ error: { status: 404, code: "BOARD_NOT_FOUND", message: "" } }) });
  expect((await screen.findByRole("alert")).textContent).toContain(
    t("boards.publications.loadError"),
  );
  expect(screen.queryByText(t("boards.publications.empty"))).toBeNull();
});
