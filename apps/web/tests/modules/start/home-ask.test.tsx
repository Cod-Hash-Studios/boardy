import { afterEach, expect, it } from "bun:test";
import { aReference } from "@app/types/modules/library/testing";
import type { StartDTO } from "@app/types/modules/start/dto";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { picturesOf } from "@/components/references/picture";
import { HomeAsk } from "@/modules/start/components/home-ask";
import { useHomeDraft } from "@/stores/home-draft";
import { type ApiAnswers, installApi, success } from "../../helpers/api";
import { ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const START: StartDTO = {
  step: "references",
  words: "A shop for one chair",
  references: [],
  organizationId: ORGANIZATION_A,
  board: { id: "00000000-0000-4000-8000-0000000000b1", name: "Shop for one chair" },
};
const SHELF = picturesOf([aReference("linear"), aReference("bank")]);

afterEach(() => useHomeDraft.getState().reset());

function open(answers: ApiAnswers = {}) {
  const calls = installApi({
    "POST /api/v1/start/again": () => ({ data: success(START) }),
    "PATCH /api/v1/start": () => ({ data: success(START) }),
    ...answers,
  });
  const loaded: string[] = [];
  renderWithProviders(<HomeAsk marks={null} shelf={SHELF} load={(path) => loaded.push(path)} />, {
    queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })),
  });
  return { calls, loaded };
}

const field = () => screen.getByRole("textbox", { name: t("start.arrival.title") });
const attached = () => screen.queryByRole("list", { name: t("common.references.attached") });

it("STA-28: the words alone make a board, and the start opens on them", async () => {
  const { calls, loaded } = open();
  await userEvent.type(field(), "A shop for one chair{Enter}");
  await waitFor(() => expect(loaded).toEqual(["/start"]));
  expect(calls.map(({ route, body }) => [route, body])).toEqual([
    ["POST /api/v1/start/again", { words: "A shop for one chair" }],
  ]);
});

it("STA-29: a picture of the shelf is attached by a press, taken back by another, and goes with the words", async () => {
  const { calls, loaded } = open();
  const linear = screen.getByRole("button", { name: "The page of linear" });
  await userEvent.click(linear);
  expect(linear.getAttribute("aria-pressed")).toBe("true");
  expect(within(attached() as HTMLElement).getAllByRole("img")).toHaveLength(1);
  await userEvent.click(linear);
  expect(attached()).toBeNull();
  await userEvent.click(linear);
  await userEvent.type(field(), "A shop for one chair{Enter}");
  await waitFor(() => expect(loaded).toEqual(["/start"]));
  expect(calls.at(-1)).toMatchObject({
    route: "PATCH /api/v1/start",
    body: { references: [{ kind: "library", picture: "linear", keep: ["title"] }] },
  });
});

it("STA-30: what did not follow goes on with the same board once sent again", async () => {
  let refused = true;
  const { calls, loaded } = open({
    "PATCH /api/v1/start": () => {
      if (!refused) return { data: success(START) };
      refused = false;
      return { error: { message: "down", code: "INTERNAL_ERROR", status: 500 } };
    },
  });
  await userEvent.click(screen.getByRole("button", { name: "The page of bank" }));
  await userEvent.type(field(), "A shop for one chair{Enter}");
  await screen.findByRole("alert");
  expect(loaded).toEqual([]);
  await userEvent.click(screen.getByRole("button", { name: t("start.arrival.send") }));
  await waitFor(() => expect(loaded).toEqual(["/start"]));
  expect(calls.filter(({ route }) => route === "POST /api/v1/start/again")).toHaveLength(1);
});
