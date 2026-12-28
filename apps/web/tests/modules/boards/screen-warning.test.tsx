import { expect, it } from "bun:test";
import type { ScreenPlaceDTO } from "@app/types/modules/boards/dto";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BoardPhone } from "@/modules/boards/components/board-phone";
import { ScreenWarningMark } from "@/modules/boards/components/screen-warning-mark";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const SENTENCE = t("boards.board.drawnWarning.viewport_bound");

it("marks a screen its drawing could not show whole, its sentence its name and its tooltip, the keyboard's too", async () => {
  renderWithProviders(<ScreenWarningMark warnings={["viewport_bound"]} />);
  // The kit's tooltip, loaded with the first cut screen: its trigger, a button the keyboard reaches.
  const mark = await screen.findByRole("button", { name: SENTENCE });
  // A mark, never a border: a ring only on keyboard focus.
  expect(mark.className).not.toMatch(/(^|\s)(border|ring)(-|\s|$)/);
  await userEvent.tab();
  expect(document.activeElement).toBe(mark);
  await userEvent.hover(mark);
  await waitFor(() =>
    expect(
      [...document.querySelectorAll("[data-slot=tooltip-content]")].map((one) => one.textContent),
    ).toContain(SENTENCE),
  );
});

it("marks nothing when the drawing found nothing", () => {
  const { container } = renderWithProviders(<ScreenWarningMark warnings={[]} />);
  expect(container.querySelector("[role=img], button")).toBeNull();
});

it("BRD-66: a fault this page's release does not know yet says what to do alone", async () => {
  renderWithProviders(<ScreenWarningMark warnings={["later" as "too_wide"]} />);
  const fix = t("boards.board.drawnWarning.fix");
  expect(await screen.findByRole("button", { name: fix })).toBeTruthy();
});

it("BRD-09, BRD-66: the phone's list marks a cut screen, and one whose text is, beside its name", async () => {
  const place = (
    id: string,
    title: string,
    { drawnWarnings = [], faults = [] }: Partial<ScreenPlaceDTO> = {},
  ): ScreenPlaceDTO => ({
    id,
    parentId: null,
    title,
    x: 0,
    y: 0,
    w: 390,
    h: 844,
    frameH: 844,
    drawnWarnings,
    faults,
    stillUrl: null,
    thumbUrl: null,
    largeUrl: null,
    sharpUrl: null,
    far: null,
    path: `${id}.html`,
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
  const board = {
    id: "00000000-0000-4000-8000-0000000000b1",
    projectId: "00000000-0000-4000-8000-0000000000a1",
    name: "Maquettes app",
    myAccess: "edit",
    pages: [{ id: "00000000-0000-4000-8000-0000000000e1", name: "Page 1", position: 0 }],
    page: {
      id: "00000000-0000-4000-8000-0000000000e1",
      boardId: "00000000-0000-4000-8000-0000000000b1",
      name: "Page 1",
      position: 0,
      nodes: [],
      screens: [
        place("00000000-0000-4000-8000-0000000002a1", "Accueil", {
          drawnWarnings: ["viewport_bound"],
        }),
        place("00000000-0000-4000-8000-0000000002a2", "Connexion"),
        place("00000000-0000-4000-8000-0000000002a3", "Panier", {
          faults: ["text_unfit", "small_target"],
        }),
      ],
      revision: 1,
    },
  };
  renderWithProviders(
    <BoardPhone
      board={board as unknown as Parameters<typeof BoardPhone>[0]["board"]}
      project={{ id: board.projectId, name: "Pomelo" }}
      menuOpen={false}
      onMenu={() => {}}
      onLibrary={() => {}}
    />,
  );
  const [cut, whole, faulty] = ["Accueil", "Connexion", "Panier"].map(
    (title) =>
      screen
        .getAllByRole("listitem")
        .find((item) => item.textContent?.includes(title)) as HTMLElement,
  ) as [HTMLElement, HTMLElement, HTMLElement];
  expect(await within(cut).findByRole("button", { name: SENTENCE })).toBeTruthy();
  expect(within(whole).queryByRole("button")).toBeNull();
  // What does not hold, then what to do, once.
  const said = ["text_unfit", "small_target", "fix"]
    .map((kind) => t(`boards.board.drawnWarning.${kind}`))
    .join(" ");
  expect(await within(faulty).findByRole("button", { name: said })).toBeTruthy();
});
