import { beforeEach, expect, it } from "bun:test";
import type { ClientProposalsDTO } from "@app/types/modules/proposals/dto";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ClientProposals } from "@/modules/proposals/components/client-proposals";
import { type ApiAnswers, installApi } from "../../helpers/api";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const TOKEN = "t".repeat(43);
const [A, B, HOME] = ["a1", "a2", "a3"].map((end) => `0190c0de-0000-7000-8000-0000000000${end}`);

beforeEach(() => installApi({}));

const place = (over: Partial<ClientProposalsDTO["places"][number]> = {}) => ({
  id: HOME ?? "",
  title: "Accueil",
  proposals: [
    { id: A ?? "", name: "Studio blanc", version: "1.a", pages: [] },
    { id: B ?? "", name: "Coup de feu", version: "3.b", pages: [] },
  ],
  opinion: null,
  ...over,
});

const page = (places: ClientProposalsDTO["places"]) => (
  <ClientProposals shown={{ name: "Léa", places }} token={TOKEN} frame={() => null} />
);
function shown(places: ClientProposalsDTO["places"], answers: ApiAnswers = {}) {
  const calls = installApi(answers);
  const { rerender } = renderWithProviders(page(places));
  return { calls, readAgain: (again: ClientProposalsDTO["places"]) => rerender(page(again)) };
}
const SENT: ApiAnswers = { "POST /api/v1/public/proposals/opinions": () => ({ data: null }) };
const WRITTEN_AGAIN = [{ id: A ?? "", name: "Studio blanc", version: "2.a", pages: [] }];
const sendButton = (key: "send" | "sendAgain" = "send") =>
  screen.getByRole("button", { name: t(`proposals.client.${key}`) });

it("PRP-20: sends the one chosen, why, and the version of it looked at", async () => {
  const user = userEvent.setup();
  const { calls } = shown([place()], SENT);
  await user.click(screen.getByRole("radio", { name: "Coup de feu" }));
  await user.type(screen.getByRole("textbox"), "Plus chaleureux");
  await user.click(sendButton());
  await screen.findByText(t("proposals.client.sent"));
  expect(calls.map((one) => one.body)).toEqual([
    { token: TOKEN, proposal: B, version: "3.b", words: "Plus chaleureux" },
  ]);
});

it("PRP-20: refused since it changed, it asks to look again", async () => {
  const user = userEvent.setup();
  shown([place()], {
    "POST /api/v1/public/proposals/opinions": () => ({
      error: { code: "CONFLICT", message: "changed", status: 409 },
    }),
  });
  await user.click(screen.getByRole("radio", { name: "Studio blanc" }));
  await user.click(sendButton());
  const alert = await screen.findByRole("alert");
  await waitFor(() => expect(alert.textContent).toBe(t("proposals.client.changed")));
  expect(screen.queryByText(t("proposals.client.sent"))).toBeNull();
});

it("PRP-20: an opinion of what one was before asks for another", () => {
  shown([place({ opinion: { proposalId: A ?? "", words: "Oui", stale: true } })]);
  expect(screen.getByRole("alert").textContent).toBe(t("proposals.client.changed"));
  expect(screen.getByRole("radio", { name: "Studio blanc" }).getAttribute("aria-checked")).toBe(
    "true",
  );
  expect(sendButton("sendAgain").getAttribute("type")).toBe("submit");
});

it("PRP-20: left open, it says that the one preferred changed since the opinion was sent", async () => {
  const user = userEvent.setup();
  const { readAgain } = shown([place()], SENT);
  await user.click(screen.getByRole("radio", { name: "Studio blanc" }));
  await user.click(sendButton());
  await screen.findByText(t("proposals.client.sent"));
  readAgain([
    place({
      proposals: WRITTEN_AGAIN,
      opinion: { proposalId: A ?? "", words: "", stale: true },
    }),
  ]);
  expect(screen.queryByText(t("proposals.client.sent"))).toBeNull();
  expect(screen.getByRole("alert").textContent).toBe(t("proposals.client.changed"));
});

it("PRP-20: left open, it says that the one chosen changed before the opinion was sent", async () => {
  const user = userEvent.setup();
  const { calls, readAgain } = shown([place()], SENT);
  await user.click(screen.getByRole("radio", { name: "Studio blanc" }));
  await user.type(screen.getByRole("textbox"), "Le grand titre");
  expect(screen.queryByRole("alert")).toBeNull();
  readAgain([place({ proposals: WRITTEN_AGAIN })]);
  expect(screen.getByRole("alert").textContent).toBe(t("proposals.client.changed"));
  await user.click(sendButton());
  await screen.findByText(t("proposals.client.sent"));
  expect(calls.map((one) => one.body)).toEqual([
    { token: TOKEN, proposal: A, version: "2.a", words: "Le grand titre" },
  ]);
  expect(screen.queryByRole("alert")).toBeNull();
});

it("PRP-20: left open, the one chosen gone since, nothing is chosen any more", async () => {
  const user = userEvent.setup();
  const { readAgain } = shown([place()]);
  await user.click(screen.getByRole("radio", { name: "Coup de feu" }));
  readAgain([place({ proposals: WRITTEN_AGAIN })]);
  expect(screen.getByRole("radio").getAttribute("aria-checked")).toBe("false");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("PRP-19: says the choice is made once nothing is open", () => {
  shown([place({ proposals: [] })]);
  expect(screen.queryByText(t("proposals.client.decided.title"))).not.toBeNull();
  expect(screen.queryByRole("radio")).toBeNull();
});
