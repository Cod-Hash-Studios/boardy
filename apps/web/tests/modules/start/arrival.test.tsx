import { afterEach, describe, expect, it } from "bun:test";
import type { StartDTO } from "@app/types/modules/start/dto";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { LibraryPicture } from "@/components/references/picture";
import { Arrival } from "@/modules/start/components/arrival";
import { type Answer, installApi, success } from "../../helpers/api";
import { signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const START: StartDTO = {
  step: "references",
  words: "A page for a wooden chair",
  references: [],
  organizationId: "00000000-0000-4000-8000-0000000000a1",
  board: { id: "00000000-0000-4000-8000-0000000000b1", name: "Wooden chair" },
};
const CHAIR: LibraryPicture = {
  id: "chair",
  title: "Chair",
  small: "/s.webp",
  medium: "/m.webp",
  large: "/l.webp",
  width: 1200,
  height: 900,
  keep: [{ id: "title", label: "the giant title", area: { x: 1, y: 7, w: 98, h: 47 } }],
};

function render(
  { name = "Nate" }: { name?: string } = {},
  answer: Answer<"POST /api/v1/start"> = { data: success(START) },
) {
  const calls = installApi({ "POST /api/v1/start": () => answer });
  const loaded: string[] = [];
  renderWithProviders(
    <Arrival
      name={name}
      email="nate@test.dev"
      around={[]}
      starters={[{ kind: "site", picture: CHAIR }]}
      marks={null}
      load={(path) => loaded.push(path)}
    />,
    { queryClient: signedInCache() },
  );
  return { calls, loaded };
}

const words = () => screen.getByRole("textbox", { name: t("start.arrival.title") });
const send = () => screen.getByRole("button", { name: t("start.arrival.send") });

it("STA-01, STA-04: asks what is made and nothing else, then opens the start", async () => {
  const { calls, loaded } = render();
  expect(screen.getAllByRole("textbox")).toHaveLength(1);
  await userEvent.type(words(), "A page for a wooden chair");
  await userEvent.click(send());
  await waitFor(() => expect(loaded).toEqual(["/start"]));
  expect(calls.map(({ body }) => body)).toEqual([
    { name: "Nate", words: "A page for a wooden chair" },
  ]);
});

it("STA-02: asks no name, and takes it from the address when their provider gave none", async () => {
  const { calls, loaded } = render({ name: "" });
  await userEvent.type(words(), "A page for a wooden chair");
  await userEvent.click(send());
  await waitFor(() => expect(loaded).toEqual(["/start"]));
  expect(calls.map(({ body }) => body)).toEqual([
    { name: "Nate", words: "A page for a wooden chair" },
  ]);
});

describe("STA-24: what was written on the landing", () => {
  afterEach(() => localStorage.clear());
  const wrote = (sent: boolean) =>
    localStorage.setItem("boardy.wish", JSON.stringify({ words: "A shop for one chair", sent }));

  it("begins the start by itself once sent, and is kept by the browser no longer", async () => {
    wrote(true);
    const { calls, loaded } = render();
    await waitFor(() => expect(loaded).toEqual(["/start"]));
    expect(calls.map(({ body }) => body)).toEqual([
      { name: "Nate", words: "A shop for one chair" },
    ]);
    expect(localStorage.getItem("boardy.wish")).toBeNull();
  });

  it("waits in the field when it was only written", async () => {
    wrote(false);
    const { calls } = render();
    await waitFor(() =>
      expect((words() as HTMLTextAreaElement).value).toBe("A shop for one chair"),
    );
    expect(calls).toHaveLength(0);
  });

  it("stays in the field, and in the browser, when it could not be sent", async () => {
    wrote(true);
    const { loaded } = render(
      {},
      { error: { status: 500, code: "INTERNAL_ERROR", message: "Down" } },
    );
    await waitFor(() =>
      expect((words() as HTMLTextAreaElement).value).toBe("A shop for one chair"),
    );
    expect(loaded).toHaveLength(0);
    expect(localStorage.getItem("boardy.wish")).not.toBeNull();
  });
});

it("STA-03: a picture starts the field with an example that may be changed", async () => {
  render();
  await userEvent.click(screen.getByRole("button", { name: t("start.arrival.kinds.site") }));
  expect((words() as HTMLTextAreaElement).value).toBe(t("start.arrival.examples.site"));
  expect(document.activeElement).toBe(words());
});

it("opens the onboarding of who was invited since the page was drawn", async () => {
  const { loaded } = render(
    {},
    { error: { status: 409, code: "START_INVITED", message: "Invited" } },
  );
  await userEvent.type(words(), "A page for a wooden chair");
  await userEvent.click(send());
  await waitFor(() => expect(loaded).toEqual(["/welcome"]));
});

it("ONB-07: an invitation's link of ours opens, another address does not", async () => {
  const { loaded } = render();
  await userEvent.click(screen.getByRole("button", { name: t("start.arrival.invited") }));
  const link = await screen.findByLabelText(t("start.arrival.inviteLink"));
  await userEvent.type(link, "https://elsewhere.test/invitations/1");
  await userEvent.click(screen.getByRole("button", { name: t("start.arrival.inviteOpen") }));
  expect(await screen.findByText(t("start.arrival.inviteLinkRefused"))).not.toBeNull();
  await userEvent.clear(link);
  await userEvent.type(link, `${window.location.origin}/invitations/1`);
  await userEvent.click(screen.getByRole("button", { name: t("start.arrival.inviteOpen") }));
  await waitFor(() => expect(loaded).toEqual(["/invitations/1"]));
  expect(screen.getByRole("button", { name: t("start.arrival.notYou") })).not.toBeNull();
});
