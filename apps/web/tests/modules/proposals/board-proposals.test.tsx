import { afterAll, beforeEach, expect, it } from "bun:test";
import type { ProjectDTO } from "@app/types/modules/projects/dto";
import type { ProposalDTO } from "@app/types/modules/proposals/dto";
import { aProposal } from "@app/types/modules/proposals/testing";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  BoardProposals,
  type ProposalsSurface,
} from "@/modules/proposals/components/board-proposals";
import { pageOf } from "@/modules/proposals/components/places";
import { type ApiAnswers, installApi, success } from "../../helpers/api";
import { signedInCache } from "../../helpers/fixtures";
import { asWritten, messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();

/** Whether what is drawn is in sight: happy-dom lays nothing out, and tells no observer. */
let inSight = true;
class Sight extends IntersectionObserver {
  readonly #tell: IntersectionObserverCallback;
  constructor(tell: IntersectionObserverCallback) {
    super(tell);
    this.#tell = tell;
  }
  override observe() {
    this.#tell([{ isIntersecting: inSight } as IntersectionObserverEntry], this);
  }
}
const Told = globalThis.IntersectionObserver;
const observed = (by: typeof IntersectionObserver) => {
  window.IntersectionObserver = by;
  globalThis.IntersectionObserver = by;
};
beforeEach(() => {
  inSight = true;
  observed(Sight);
});
// The suite is one process: the next file finds its own.
afterAll(() => observed(Told));

const PROJECT = "0190c0de-0000-7000-8000-00000000b009";
const HOME = "0190c0de-0000-7000-8000-00000000b003";

const surface: ProposalsSurface = {
  boardId: aProposal().boardId,
  projectId: PROJECT,
  access: "edit",
  screens: [
    { id: HOME, name: "Accueil", x: 0, y: 0, w: 1440, h: 900, url: "about:blank", version: "1" },
  ],
  onView: () => () => undefined,
  panel: true,
  setPanel: () => undefined,
  setCount: () => undefined,
  show: () => undefined,
};

function shown(
  answers: ApiAnswers,
  over: Partial<ProposalsSurface> = {},
  myAccess: ProjectDTO["myAccess"] = "edit",
) {
  const calls = installApi({
    "GET /api/v1/projects/{id}": () => ({
      data: success({
        id: PROJECT,
        name: "Pomelo",
        logo: { color: "#ff6600", image: null },
        figures: { boards: 1, people: 1, agents: 0 },
        myAccess,
        revision: 1,
      }),
    }),
    ...answers,
  });
  renderWithProviders(
    <BoardProposals
      surface={{ ...surface, ...over }}
      mayShare
      frame={(page) => <span>{`page ${page.title}`}</span>}
    />,
    { queryClient: signedInCache() },
  );
  return calls;
}

const listing = (list: ProposalDTO[]): ApiAnswers => ({
  "GET /api/v1/boards/{id}/proposals": () => ({ data: success(list) }),
});

it("PRP-16: shows a proposal in its screen's place from its letter, and the screen again from « Actuel »", async () => {
  shown(listing([aProposal()]), { panel: false });
  const letters = await screen.findByRole("group", {
    name: t("proposals.board.letters", { screen: "Accueil" }),
    hidden: true,
  });
  const press = (name: string) =>
    userEvent.click(within(letters).getByRole("button", { name, hidden: true }));
  expect(screen.queryByText("page A, Studio blanc")).toBeNull();
  await press("A, Studio blanc");
  expect(screen.queryByText("page A, Studio blanc")).not.toBeNull();
  await press(t("proposals.board.current"));
  expect(screen.queryByText("page A, Studio blanc")).toBeNull();
});

it("PRP-16: shows one proposal at a time on a screen that stands in two places", async () => {
  const section = aProposal({
    id: "0190c0de-0000-7000-8000-00000000b0aa",
    screenId: null,
    sectionId: "0190c0de-0000-7000-8000-00000000b0ab",
    name: "Tout bleu",
  });
  shown(listing([aProposal(), section]), { panel: false });
  const press = async (name: string) =>
    userEvent.click(await screen.findByRole("button", { name, hidden: true }));
  await press("A, Studio blanc");
  await press("A, Tout bleu");
  expect(screen.queryByText("page A, Studio blanc")).toBeNull();
  expect(screen.queryByText("page A, Tout bleu")).not.toBeNull();
  const [own, whole] = screen.getAllByRole("group", { hidden: true });
  const over = (letters: HTMLElement | undefined) =>
    letters?.closest<HTMLElement>('[style*="--beside"]')?.style.getPropertyValue("--beside");
  expect(over(own)).toBeTruthy();
  expect(over(own)).not.toBe(over(whole));
});

it("PRP-16: draws no page out of sight", async () => {
  inSight = false;
  shown(listing([aProposal()]));
  const panel = await screen.findByRole("region", { name: t("proposals.board.list") });
  await userEvent.click(await within(panel).findByRole("button", { name: "A, Studio blanc" }));
  expect(screen.queryByText("page A, Studio blanc")).toBeNull();
});

it("PRP-17: asks why before one is kept from the comparison, then shows the screen again", async () => {
  const user = userEvent.setup();
  const other = aProposal({
    id: "0190c0de-0000-7000-8000-00000000b0ac",
    letter: "B",
    name: "Bleu",
  });
  const calls = shown({
    ...listing([aProposal(), other]),
    "PUT /api/v1/proposals/{id}/decision": () => ({
      data: success({ ...other, state: "kept", revision: 2 }),
    }),
  });
  const panel = await screen.findByRole("region", { name: t("proposals.board.list") });
  const row = await within(panel).findByRole("button", { name: "A, Studio blanc" });
  await user.click(row);
  await user.click(within(panel).getByRole("button", { name: t("proposals.board.compare") }));
  const view = await screen.findByRole("dialog");
  await user.click(
    within(view).getByRole("button", { name: t("proposals.decide.keepNamed", { letter: "B" }) }),
  );
  // Asked why first: nothing is decided by the press that opens the question.
  const asked = within(
    await screen.findByRole("dialog", { name: t("proposals.decide.keepNamed", { letter: "B" }) }),
  );
  expect(calls.some((call) => call.route === "PUT /api/v1/proposals/{id}/decision")).toBe(false);
  await user.type(
    asked.getByLabelText(t("proposals.decide.why"), asWritten),
    "Le bleu fait sérieux",
  );
  await user.click(asked.getByRole("button", { name: t("proposals.decide.keep") }));
  await waitFor(() => expect(row.getAttribute("aria-pressed")).toBe("false"));
  expect(calls.find((call) => call.route === "PUT /api/v1/proposals/{id}/decision")?.body).toEqual({
    state: "kept",
    reason: "Le bleu fait sérieux",
    overwrite: false,
  });
});

it("PRP-17, PRP-18: says a refusal in the view that covers the page", async () => {
  const user = userEvent.setup();
  const moved = { error: { code: "REVISION_CHANGED", status: 412, message: "refused" } } as const;
  shown({
    ...listing([aProposal()]),
    "PUT /api/v1/proposals/{id}/decision": () => moved,
    "GET /api/v1/boards/{id}/mix": () => ({ data: success({ screens: [], blocks: [] }) }),
    "POST /api/v1/boards/{id}/mixes": () => moved,
  });
  await user.click(await screen.findByRole("button", { name: t("proposals.board.compare") }));
  const view = within(await screen.findByRole("dialog"));
  const refused = async () =>
    expect((await view.findByRole("alert")).textContent).toBe(t("common.errors.REVISION_CHANGED"));
  await user.click(
    view.getByRole("button", { name: t("proposals.decide.keepNamed", { letter: "A" }) }),
  );
  await user.click(await screen.findByRole("button", { name: t("proposals.decide.keep") }));
  await refused();
  await user.click(view.getByRole("tab", { name: t("proposals.compare.mix") }));
  await user.click(await view.findByRole("button", { name: t("proposals.mix.create") }));
  await refused();
});

it("keeps one over what was written since only once asked again, and makes a rule of the reason", async () => {
  const user = userEvent.setup();
  const calls = shown({
    ...listing([aProposal()]),
    "PUT /api/v1/proposals/{id}/decision": ({ body }) =>
      (body as { overwrite: boolean }).overwrite
        ? { data: success(aProposal({ state: "kept", revision: 2 })) }
        : { error: { code: "CONFLICT", message: "Written since", status: 409 } },
    "GET /api/v1/projects/{id}/rules": () => ({
      data: success({ path: "rules.md", text: "- Vert seul\n", sha256: "a".repeat(64) }),
    }),
    "PUT /api/v1/projects/{id}/rules": ({ body }) => ({
      data: success({
        path: "rules.md",
        text: (body as { text: string }).text,
        sha256: "b".repeat(64),
      }),
    }),
  });
  const panel = await screen.findByRole("region", { name: t("proposals.board.list") });
  await user.click(await within(panel).findByRole("button", { name: "A, Studio blanc" }));
  // There before a word is written, so nothing takes the button's place under their press.
  const rule = within(panel).getByRole("checkbox", { name: t("proposals.decide.rule") });
  expect(rule.getAttribute("aria-disabled")).toBe("true");
  await user.type(
    within(panel).getByLabelText(t("proposals.decide.why"), asWritten),
    "Pas de film dans une entête",
  );
  await user.click(rule);
  await user.click(within(panel).getByRole("button", { name: t("proposals.decide.keep") }));
  await user.click(
    await within(panel).findByRole("button", { name: t("proposals.decide.keepAnyway") }),
  );
  await waitFor(() =>
    expect(calls.find((call) => call.route === "PUT /api/v1/projects/{id}/rules")?.body).toEqual({
      text: "- Vert seul\n- Pas de film dans une entête\n",
      base: "a".repeat(64),
    }),
  );
  expect(
    calls.filter((call) => call.route === "PUT /api/v1/proposals/{id}/decision").map((c) => c.body),
  ).toEqual([
    { state: "kept", reason: "Pas de film dans une entête", overwrite: false },
    { state: "kept", reason: "Pas de film dans une entête", overwrite: true },
  ]);
});

it("compares the screen as it is with its proposals, and lays one over another", async () => {
  const user = userEvent.setup();
  shown(listing([aProposal()]));
  await user.click(await screen.findByRole("button", { name: t("proposals.board.compare") }));
  const view = await screen.findByRole("dialog");
  for (const name of [t("proposals.compare.current"), "A, Studio blanc"])
    expect(within(view).queryByRole("region", { name })).not.toBeNull();
  await user.click(within(view).getByRole("tab", { name: t("proposals.compare.laid") }));
  const laid = within(
    await within(view).findByRole("region", { name: t("proposals.compare.title") }),
  );
  expect(laid.queryByText("page Accueil")).not.toBeNull();
  expect(laid.queryByText("page A, Studio blanc")).not.toBeNull();
});

it("compares pages no larger than they are, with what a client said of one over its page", async () => {
  const user = userEvent.setup();
  const [home] = surface.screens;
  if (!home) throw new Error("a screen");
  const opinions = [
    { name: "Léa", words: "Plus chaleureux", stale: false, at: "2026-12-20T10:00:00.000Z" },
  ];
  shown(listing([aProposal({ opinions })]), { screens: [{ ...home, w: 390, h: 844 }] });
  await user.click(await screen.findByRole("button", { name: t("proposals.board.compare") }));
  const view = await screen.findByRole("dialog");
  expect(within(view).queryByRole("list", { name: t("proposals.board.opinions") })).not.toBeNull();
  const widthOf = (page: HTMLElement) =>
    page.closest<HTMLElement>('[style*="max-width"]')?.style.maxWidth;
  for (const name of [t("proposals.compare.current"), "A, Studio blanc"])
    expect(widthOf(within(within(view).getByRole("region", { name })).getByText(/^page /))).toBe(
      "390px",
    );
});

it("PRP-18: mixes proposals, names what has no place, and keeps the mix as one more", async () => {
  const user = userEvent.setup();
  const layers = { mood: false, layout: false, content: false };
  const mood = aProposal({ layers: { ...layers, mood: true } });
  const layout = aProposal({
    id: "0190c0de-0000-7000-8000-00000000b0ac",
    letter: "B",
    name: "Large",
    layers: { ...layers, layout: true },
  });
  const mixed = aProposal({ id: "0190c0de-0000-7000-8000-00000000b0ad", letter: "C" });
  let refused = true;
  const calls = shown({
    ...listing([mood, layout]),
    "GET /api/v1/boards/{id}/mix": () => ({
      data: success({
        screens: [
          {
            id: HOME,
            path: "home.html",
            title: "Accueil",
            url: `https://ecrans.test/home.html?mood=${mood.id}`,
            lost: [{ kind: "text", words: "Un mot" }],
          },
        ],
        blocks: [],
      }),
    }),
    "POST /api/v1/boards/{id}/mixes": () => ({ data: success(mixed) }),
    "PUT /api/v1/proposals/{id}/decision": () => {
      if (!refused) return { data: success({ ...mixed, state: "kept", revision: 2 }) };
      refused = false;
      return { error: { code: "CONFLICT", message: "Written since", status: 409 } };
    },
  });
  await user.click(await screen.findByRole("button", { name: t("proposals.board.compare") }));
  const view = await screen.findByRole("dialog");
  await user.click(within(view).getByRole("tab", { name: t("proposals.compare.mix") }));
  expect(await within(view).findByText(/Un mot/)).not.toBeNull();
  const moods = within(within(view).getByRole("group", { name: t("proposals.mix.mood") }));
  expect(moods.getByRole("button", { name: "A, Studio blanc" }).getAttribute("aria-pressed")).toBe(
    "true",
  );
  expect(
    moods
      .getByRole("button", { name: t("proposals.mix.none", { letter: "B, Large" }) })
      .getAttribute("aria-disabled"),
  ).toBe("true");
  await user.click(within(view).getByRole("button", { name: t("proposals.mix.keep") }));
  await user.click(
    await within(view).findByRole("button", { name: t("proposals.decide.keepAnyway") }),
  );
  await waitFor(() => expect(screen.queryAllByRole("dialog").length).toBe(0));
  const sent = (route: string) => calls.filter((call) => call.route === route);
  expect(sent("POST /api/v1/boards/{id}/mixes").map((call) => call.body)).toEqual([
    {
      screen: HOME,
      mood: mood.id,
      layout: layout.id,
      name: "A × B",
      revisions: { [mood.id]: 1, [layout.id]: 1 },
    },
  ]);
  expect(sent("PUT /api/v1/proposals/{id}/decision").length).toBe(2);
});

it("lists what was decided and why, and lets who only views decide nothing", async () => {
  const decided = aProposal({
    state: "discarded",
    decision: {
      reason: "Trop sombre",
      by: { id: null, name: "Camille", agent: "Claude" },
      said: "écarte la A",
      at: "2026-12-21T09:00:00.000Z",
    },
  });
  const reopen = {
    name: t("proposals.decide.reopenNamed", { letter: "A", name: "Studio blanc" }),
    hidden: true,
  };
  shown(listing([decided]), { access: "edit" });
  await screen.findByRole("button", reopen);
  cleanup();
  shown(listing([decided]), { access: "view" });
  expect(await screen.findByText("Trop sombre")).not.toBeNull();
  expect(screen.queryByText(/Camille, transmis par Claude/)).not.toBeNull();
  expect(screen.queryByText(/écarte la A/)).not.toBeNull();
  expect(screen.queryByRole("button", reopen)).toBeNull();
});

it("PRP-22: tells every decision of the board on one screen, and adds a rule beside them", async () => {
  const user = userEvent.setup();
  const by = { id: null, name: "Camille", agent: null };
  const decided = (reason: string, at: string) => ({ reason, by, said: null, at });
  const elsewhere = "0190c0de-0000-7000-8000-00000000b0ff";
  const [on] = aProposal().screens;
  if (!on) throw new Error("a screen");
  const kept = aProposal({
    state: "kept",
    decision: decided("On voit les plats", "2026-12-20T10:00:00.000Z"),
  });
  const discarded = aProposal({
    id: "0190c0de-0000-7000-8000-00000000b0ac",
    screenId: elsewhere,
    screens: [{ ...on, id: elsewhere, title: "Tarifs" }],
    letter: "B",
    state: "discarded",
    decision: decided("Trop sombre", "2026-12-21T10:00:00.000Z"),
  });
  const beside = aProposal({
    id: "0190c0de-0000-7000-8000-00000000b0ad",
    letter: "C",
    name: "Tout bleu",
    state: "discarded",
    decision: decided("Trop froid", "2026-12-19T10:00:00.000Z"),
  });
  const calls = shown({
    ...listing([kept, discarded, beside]),
    "GET /api/v1/projects/{id}/rules": () => ({
      data: success({ path: "rules.md", text: "- Vert seul\n", sha256: "a".repeat(64) }),
    }),
    "PUT /api/v1/projects/{id}/rules": ({ body }) => ({
      data: success({
        path: "rules.md",
        text: (body as { text: string }).text,
        sha256: "b".repeat(64),
      }),
    }),
  });
  await user.click(await screen.findByRole("button", { name: t("proposals.board.decisions") }));
  const journal = within(await screen.findByRole("dialog"));
  expect(await journal.findByText("Vert seul")).not.toBeNull();
  expect(
    journal.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent),
  ).toEqual(["Tarifs", "Accueil", t("proposals.journal.rules")]);
  expect(journal.queryByText("On voit les plats")).not.toBeNull();
  expect(journal.queryByText("Trop sombre")).not.toBeNull();
  // Those of a screen on this page are drawn, the discarded one too.
  expect(journal.getAllByText(/^page /).map((page) => page.textContent)).toEqual([
    "page A, Studio blanc",
    "page C, Tout bleu",
  ]);
  await user.type(
    journal.getByRole("textbox", { name: t("proposals.journal.newRule") }),
    "Un seul bouton",
  );
  await user.click(journal.getByRole("button", { name: t("proposals.journal.addRule") }));
  await waitFor(() =>
    expect(calls.find((call) => call.route === "PUT /api/v1/projects/{id}/rules")?.body).toEqual({
      text: "- Vert seul\n- Un seul bouton\n",
      base: "a".repeat(64),
    }),
  );
});

it("PRP-14, PRP-22: a guest of the board alone is shown no rule of its project, nor asked for one", async () => {
  const user = userEvent.setup();
  const calls = shown(listing([aProposal()]), {}, null);
  const panel = await screen.findByRole("region", { name: t("proposals.board.list") });
  await user.click(await within(panel).findByRole("button", { name: "A, Studio blanc" }));
  await within(panel).findByRole("button", { name: t("proposals.decide.keep") });
  expect(within(panel).queryByRole("checkbox")).toBeNull();
  await user.click(screen.getByRole("button", { name: t("proposals.board.decisions") }));
  const journal = within(await screen.findByRole("dialog"));
  await journal.findByText(t("proposals.journal.empty.title"));
  expect(journal.queryByRole("region", { name: t("proposals.journal.rules") })).toBeNull();
  expect(calls.map((call) => call.route)).not.toContain("GET /api/v1/projects/{id}/rules");
});

it("PRP-08: puts the screen back once a proposal kept was written again", async () => {
  const user = userEvent.setup();
  const calls = shown({
    ...listing([aProposal({ inPlace: true, revision: 3 })]),
    "PUT /api/v1/proposals/{id}/decision": () => ({ data: success(aProposal({ revision: 4 })) }),
  });
  const name = t("proposals.decide.putBackNamed", { letter: "A", name: "Studio blanc" });
  await user.click(await screen.findByRole("button", { name }));
  await waitFor(() =>
    expect(
      calls.find((call) => call.route === "PUT /api/v1/proposals/{id}/decision")?.body,
    ).toEqual({ state: "open" }),
  );
});

it("PRP-21: gives the request for another proposal, naming the screen, to who may edit", async () => {
  const user = userEvent.setup();
  shown(listing([aProposal()]), { panel: false });
  const name = t("proposals.board.askNamed", { screen: "Accueil" });
  await user.click(await screen.findByRole("button", { name, hidden: true }));
  const words = await screen.findByLabelText(t("proposals.ask.label"));
  const asked = (words as HTMLTextAreaElement).value;
  expect(asked).toContain("home.html");
  await user.click(screen.getByRole("button", { name: t("proposals.ask.copy") }));
  // The words themselves, never read as an address.
  await waitFor(async () => expect(await navigator.clipboard.readText()).toBe(asked));
});

it("PRP-16: stands inside the screen's top once a section's name has no room above it", async () => {
  let tell: (view: { x: number; y: number; zoom: number }) => void = () => undefined;
  shown(listing([aProposal()]), {
    panel: false,
    onView: (listener) => {
      tell = listener;
      return () => undefined;
    },
  });
  const letters = await screen.findByRole("group", { hidden: true });
  const above = () =>
    letters.closest<HTMLElement>('[style*="--vz:"]')?.style.getPropertyValue("--above");
  tell({ x: 0, y: 0, zoom: 1 });
  expect(above()).toBe("1");
  tell({ x: 0, y: 0, zoom: 0.2 });
  expect(above()).toBe("0");
});

it("draws a proposal's page again once a part its screen includes changed", () => {
  const [now] = surface.screens;
  if (!now) throw new Error("a screen");
  const before = pageOf(aProposal(), now);
  expect(pageOf(aProposal(), { ...now, version: "2" })?.id).not.toBe(before?.id);
});

it("PRP-20: says which client prefers one, in their words, and that it changed since", async () => {
  const opinions = [
    { name: "Léa", words: "Plus chaleureux", stale: true, at: "2026-12-20T10:00:00.000Z" },
  ];
  shown(listing([aProposal({ opinions })]));
  const said = await screen.findByRole("list", { name: t("proposals.board.opinions") });
  expect(said.textContent).toBe(
    t("proposals.board.preferred", { name: "Léa", words: "Plus chaleureux" }) +
      t("proposals.board.preferredBefore"),
  );
});

it("PRP-19: asks a client about the place compared alone, from the comparison", async () => {
  const user = userEvent.setup();
  const elsewhere = "0190c0de-0000-7000-8000-00000000b0ff";
  const [on] = aProposal().screens;
  if (!on) throw new Error("a screen");
  const other = aProposal({
    id: "0190c0de-0000-7000-8000-00000000b0ae",
    screenId: elsewhere,
    screens: [{ ...on, id: elsewhere, title: "Tarifs" }],
  });
  const calls = shown(
    {
      ...listing([aProposal(), other]),
      "GET /api/v1/boards/{id}/proposal-links": () => ({ data: success([]) }),
      "POST /api/v1/boards/{id}/proposal-links": () => ({
        error: { message: "full", status: 409, code: "CONFLICT" },
      }),
    },
    { panel: false },
  );
  await user.click(
    await screen.findByRole("button", {
      name: t("proposals.board.compareNamed", { screen: "Accueil" }),
      hidden: true,
    }),
  );
  const compared = within(await screen.findByRole("dialog"));
  await user.click(compared.getByRole("button", { name: t("proposals.links.ask") }));
  await user.type(await screen.findByRole("textbox", { name: t("proposals.links.client") }), "Léa");
  await user.click(screen.getByRole("button", { name: t("proposals.links.create") }));
  await waitFor(() =>
    expect(calls.findLast((one) => one.route.startsWith("POST"))?.body).toMatchObject({
      places: [aProposal().screenId],
    }),
  );
});

it("PRP-19: makes a client's link, tells its address once, and no more once that link is taken back", async () => {
  const user = userEvent.setup();
  const link = {
    id: "0190c0de-0000-7000-8000-00000000b0ba",
    name: "Karim",
    places: [HOME],
    createdAt: "2026-12-20T10:00:00.000Z",
    expiresAt: "2027-01-19T10:00:00.000Z",
  };
  const made = { ...link, id: "0190c0de-0000-7000-8000-00000000b0bb", name: "Léa" };
  const token = "t".repeat(43);
  const links = [link];
  const calls = shown({
    ...listing([aProposal()]),
    "GET /api/v1/boards/{id}/proposal-links": () => ({ data: success([...links]) }),
    "POST /api/v1/boards/{id}/proposal-links": () => {
      links.push(made);
      return { data: success({ ...made, token }) };
    },
    "DELETE /api/v1/proposal-links/{id}": () => ({ data: null }),
  });
  await user.click(await screen.findByRole("button", { name: t("proposals.links.ask") }));
  await user.type(await screen.findByRole("textbox", { name: t("proposals.links.client") }), "Léa");
  await user.click(screen.getByRole("button", { name: t("proposals.links.create") }));
  const address = await screen.findByRole("textbox", { name: t("proposals.links.address") });
  expect(address.getAttribute("value")).toEndWith(`/fr/avis/${token}`);
  const sent = calls.find((one) => one.route === "POST /api/v1/boards/{id}/proposal-links");
  expect(sent?.body).toEqual({ name: "Léa", places: [aProposal().screenId], days: 30 });
  const takeBack = async (name: string) => {
    await user.click(
      await screen.findByRole("button", { name: t("proposals.links.revokeNamed", { name }) }),
    );
    await screen.findByText(t("proposals.links.revoked", { name }));
  };
  await takeBack("Karim");
  expect(address.isConnected).toBe(true);
  await takeBack("Léa");
  expect(address.isConnected).toBe(false);
  expect(screen.queryByRole("textbox", { name: t("proposals.links.client") })).not.toBeNull();
  expect(
    calls
      .filter((one) => one.route === "DELETE /api/v1/proposal-links/{id}")
      .map((one) => one.path.split("/").at(-1)),
  ).toEqual([link.id, made.id]);
});
