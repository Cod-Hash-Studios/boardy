import { afterEach, expect, it } from "bun:test";
import type { StartDTO } from "@app/types/modules/start/dto";
import { screen, waitFor } from "@testing-library/react";
import { TakeWish } from "@/modules/start/components/take-wish";
import { installApi, success } from "../../helpers/api";
import { ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { renderWithProviders } from "../../helpers/render";

const START: StartDTO = {
  step: "references",
  words: "A shop for one chair",
  references: [],
  organizationId: ORGANIZATION_A,
  board: { id: "00000000-0000-4000-8000-0000000000b1", name: "Shop for one chair" },
};

afterEach(() => localStorage.clear());

function render(goingOn?: string) {
  const calls = installApi({ "POST /api/v1/start/again": () => ({ data: success(START) }) });
  const loaded: string[] = [];
  renderWithProviders(<TakeWish load={(path) => loaded.push(path)}>{goingOn}</TakeWish>, {
    queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })),
  });
  return { calls, loaded };
}

it("STA-25: makes a board of the words sent from the landing, and opens the start", async () => {
  localStorage.setItem(
    "boardy.wish",
    JSON.stringify({ words: "A shop for one chair", sent: true }),
  );
  const { calls, loaded } = render();
  await waitFor(() => expect(loaded).toEqual(["/start"]));
  expect(calls.map(({ body }) => body)).toEqual([{ words: "A shop for one chair" }]);
  expect(localStorage.getItem("boardy.wish")).toBeNull();
});

it("makes nothing of words that were only written", async () => {
  localStorage.setItem("boardy.wish", JSON.stringify({ words: "A shop", sent: false }));
  const { calls, loaded } = render();
  await new Promise((done) => setTimeout(done, 50));
  expect(calls).toHaveLength(0);
  expect(loaded).toHaveLength(0);
});

it("STA-25: words sent since take the place of the start that goes on", async () => {
  localStorage.setItem("boardy.wish", JSON.stringify({ words: "An app for tools", sent: true }));
  const { calls, loaded } = render("the start left before");
  await waitFor(() => expect(loaded).toEqual(["/start"]));
  expect(calls.map(({ body }) => body)).toEqual([{ words: "An app for tools" }]);
  expect(screen.queryByText("the start left before")).toBeNull();
});

it("STA-14: with nothing sent since, the start that goes on stays", async () => {
  localStorage.setItem("boardy.wish", JSON.stringify({ words: "An app", sent: false }));
  const { calls, loaded } = render("the start left before");
  await new Promise((done) => setTimeout(done, 50));
  expect(calls).toHaveLength(0);
  expect(loaded).toHaveLength(0);
  expect(document.body.textContent).toContain("the start left before");
});
