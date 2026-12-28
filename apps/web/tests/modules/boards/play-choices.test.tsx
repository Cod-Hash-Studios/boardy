import { expect, it } from "bun:test";
import type { LivePeer } from "@app/data/modules/live/hooks";
import type { PlayScreenDTO } from "@app/types/modules/boards/dto";
import type { ThreadDTO } from "@app/types/modules/comments/dto";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PlayChoices } from "@/modules/boards/components/play-choices";
import { installApi, success } from "../../helpers/api";
import { ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

/** PRO-26: Play opens every prototype of the page, and says which it would have opened, and why. */
const t = messageOf();
const idOf = (n: number) => `00000000-0000-4000-8000-0000000000${n}`;
const [BOARD, PAGE, HOME, CART, CHAIRS] = [11, 12, 21, 22, 23].map(idOf) as [
  string,
  string,
  string,
  string,
  string,
];

const played = (id: string, title: string, w = 390): PlayScreenDTO => ({
  id,
  title,
  path: `${title}.html`,
  w,
  h: 844,
  frameH: 844,
  url: `https://screens.test/${title}?sig=x`,
  imageUrl: null,
  clipUrl: null,
  version: 1,
});
const flow = (n: number, name: string, screens: string[]) => ({
  id: idOf(n),
  name,
  within: null,
  screens,
});
const thread = (screenId: string): ThreadDTO => ({
  id: crypto.randomUUID(),
  boardId: BOARD,
  screen: { id: screenId, title: "chairs", pageId: PAGE },
  x: 0.5,
  y: 0.5,
  element: null,
  comments: [],
  handedTo: null,
  handedByMe: false,
  handledAt: null,
  resolvedAt: null,
  createdAt: "2026-12-07T10:00:00.000Z",
});
const JULIAN = {
  connection: "a",
  userId: "u-julian",
  name: "Julian",
  plays: CART,
} as LivePeer;

function open(over: { selected?: string; people?: LivePeer[]; play?: object } = {}) {
  installApi({
    "GET /api/v1/boards/{id}/play": () => ({
      data: success({
        boardId: BOARD,
        pageId: PAGE,
        screens: [played(HOME, "home"), played(CART, "cart"), played(CHAIRS, "chairs")],
        prototype: { startId: HOME, links: [], broken: [], states: [] },
        flows: [flow(31, "Order the chair", [HOME, CART]), flow(32, "Browse", [CHAIRS])],
        ...over.play,
      }),
    }),
    "GET /api/v1/boards/{id}/threads": () => ({
      data: success([thread(CHAIRS), thread(CHAIRS)]),
    }),
  });
  const ran: string[] = [];
  const way = (id: string) => ({
    id,
    label: id,
    icon: null,
    run: (screenId: string) => ran.push(`${id} ${screenId}`),
  });
  renderWithProviders(
    <PlayChoices
      boardId={BOARD}
      pageId={PAGE}
      selected={over.selected ?? null}
      people={over.people ?? []}
      ways={[way("beside"), way("whole")]}
    />,
    { queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })) },
  );
  const card = (name: RegExp) => screen.findByRole("button", { name });
  return { ran, card };
}

it("PRO-26: each journey is there with what goes on in it, the one Play opens chosen, and why", async () => {
  const { card } = open({ people: [JULIAN] });
  const order = await card(/^Order the chair/);
  expect(order.getAttribute("aria-pressed")).toBe("true");
  expect(within(order).getByText(t("boards.play.choices.start"))).not.toBeNull();
  expect(within(order).getByText("Julian is on it")).not.toBeNull();
  const browse = await card(/^Browse/);
  expect(browse.getAttribute("aria-pressed")).toBe("false");
  expect(await within(browse).findByText("2 open comments")).not.toBeNull();
});

it("PRO-26: another is chosen by a press, played by the next, or by any way offered", async () => {
  const { ran, card } = open();
  const user = userEvent.setup();
  await user.click(await card(/^Browse/));
  expect(ran).toEqual([]);
  await user.click(await card(/^Browse/));
  await user.click(screen.getByRole("button", { name: "whole" }));
  expect(ran).toEqual([`beside ${CHAIRS}`, `whole ${CHAIRS}`]);
  await user.click(await card(/^Order the chair/));
  await user.click(screen.getByRole("button", { name: t("boards.play.link.copy") }));
  const copied = new URL(await navigator.clipboard.readText());
  expect([copied.pathname, copied.searchParams.get("screen")]).toEqual([
    `/boards/${BOARD}/play`,
    HOME,
  ]);
});

it("PRO-26: a screen selected on the board is where its journey begins, and is said so", async () => {
  const { ran, card } = open({ selected: CART });
  const order = await card(/^Order the chair/);
  expect(within(order).getByText(t("boards.play.choices.selected"))).not.toBeNull();
  await userEvent.setup().click(order);
  expect(ran).toEqual([`beside ${CART}`]);
});

it("PRO-26: the one Play opens comes first wherever it lies, and a computer's or a phone's screens are chosen there", async () => {
  const { ran, card } = open({
    play: {
      screens: [
        played(CHAIRS, "colours", 1440),
        played(HOME, "home", 1440),
        played(CART, "home-phone"),
      ],
      flows: [flow(31, "Colours", [CHAIRS]), flow(32, "App", [HOME]), flow(33, "Phone", [CART])],
    },
  });
  await card(/^App/);
  const names = () =>
    within(screen.getByRole("list", { name: t("boards.play.choices.label") }))
      .getAllByRole("button")
      .map((one) => one.textContent?.match(/^(App|Colours|Phone)/)?.[0]);
  expect(names()).toEqual(["App", "Colours"]);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: t("boards.play.drawnFor.phone") }));
  expect(names()).toEqual(["App"]);
  await user.click(await card(/^App/));
  expect(ran).toEqual([`beside ${CART}`]);
});
