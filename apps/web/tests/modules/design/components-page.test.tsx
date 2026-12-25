import { expect, it } from "bun:test";
import type { ComponentDetailDTO, ComponentDTO } from "@app/types/modules/design/dto";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ComponentSettings } from "@/modules/design/components/component-settings";
import { ComponentSheet } from "@/modules/design/components/component-sheet";
import { ComponentsPage } from "@/modules/design/components/components-page";
import { ComponentsTab } from "@/modules/design/components/components-tab";
import { type ApiAnswers, installApi, success } from "../../helpers/api";
import { ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { keepingDesign } from "../../helpers/keep-design";
import { messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const BOARD = "00000000-0000-4000-8000-0000000000b1";
const PAGE = "00000000-0000-4000-8000-0000000000c1";

const component = (name: string, more: Partial<ComponentDTO> = {}): ComponentDTO => ({
  path: `parts/${name}.html`,
  name,
  settings: [],
  states: [],
  slots: [],
  words: false,
  code: null,
  faults: [],
  url: `https://screens.test/b/t/~${name}.html?v=1`,
  screens: [],
  ...more,
});

const bouton = component("bouton", {
  settings: [
    { name: "variante", values: ["principal", "discret"], default: "principal", once: [] },
  ],
  states: ["hover"],
  words: true,
  screens: [{ id: PAGE, pageId: PAGE, path: "home.html", title: "Accueil" }],
});

const SHA = "a".repeat(64);
const LEFT = "b".repeat(64);
const CHANGE = "00000000-0000-4000-8000-0000000000d1";
const detail: ComponentDetailDTO = {
  sha256: SHA,
  html: "<button><slot></slot></button>",
  uses: [
    {
      path: "home.html",
      sha256: SHA,
      title: "Accueil",
      screenId: PAGE,
      pageId: PAGE,
      at: 7,
      settings: { variante: "principal" },
      state: null,
      words: "Acheter",
    },
    {
      path: "parts/pied.html",
      sha256: SHA,
      title: null,
      screenId: null,
      pageId: null,
      at: 1,
      settings: {},
      state: null,
      words: null,
    },
  ],
};
const changed: ApiAnswers = {
  "GET /api/v1/boards/{id}/components/{name}": () => ({ data: success(detail) }),
  "POST /api/v1/boards/{id}/components/{name}/changes": () => ({
    data: success({ id: CHANGE, files: ["home.html"], sha256: LEFT }),
  }),
};

function render(
  components: ComponentDTO[],
  chosen?: string,
  answers: ApiAnswers | null = null,
  queryClient = signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })),
) {
  const calls = installApi({
    "GET /api/v1/boards/{id}/components": () => ({ data: success({ components }) }),
    ...answers,
  });
  renderWithProviders(
    <ComponentsPage
      board={{ id: BOARD, name: "Landing", canEdit: answers !== null }}
      chosen={chosen}
    />,
    { queryClient },
  );
  return () => calls.filter((call) => call.method === "POST").map((call) => call.body);
}

async function choose(user: ReturnType<typeof userEvent.setup>, field: string, option: string) {
  await user.click(await screen.findByRole("combobox", { name: field }));
  await user.click(await screen.findByRole("option", { name: option }));
}

it("DSG-12: sets one use alone, the next change read against what the last left", async () => {
  const posted = render([bouton], undefined, changed);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: t("design.component.where.here") }));
  await choose(user, "Variante", "discret");
  await waitFor(() => expect(posted().length).toBe(1));
  const words = await screen.findByRole("textbox", { name: t("design.component.words") });
  await waitFor(() => expect(words.hasAttribute("readonly")).toBe(false));
  await user.clear(words);
  await user.type(words, "Voir{Enter}");
  await waitFor(() => expect(posted().length).toBe(2));
  const here = { where: "here", path: "home.html", at: 7 };
  expect(posted()).toEqual([
    { ...here, sha256: SHA, settings: { variante: "discret" } },
    { ...here, sha256: LEFT, settings: {}, words: "Voir" },
  ]);
});

it("DSG-12: leaves the words to the panel for a component the board does not have", async () => {
  installApi({
    "GET /api/v1/boards/{id}/components": () => ({ data: success({ components: [] }) }),
    "GET /api/v1/boards/{id}/components/{name}": () => ({
      error: { code: "NOT_FOUND", status: 404, message: "none" },
    }),
  });
  renderWithProviders(
    <ComponentSettings
      boardId={BOARD}
      name="ailleurs"
      use={{ path: "home.html", at: 7 }}
      otherwise={<p>Texte</p>}
    />,
    { queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })) },
  );
  expect(await screen.findByText("Texte")).toBeTruthy();
});

it("DSG-12: says the board's components could not be read, rather than nothing", async () => {
  const refused = () => ({
    error: { code: "SERVICE_UNAVAILABLE" as const, status: 503, message: "none" },
  });
  installApi({
    "GET /api/v1/boards/{id}/components": refused,
    "GET /api/v1/boards/{id}/components/{name}": refused,
  });
  renderWithProviders(
    <ComponentSettings
      boardId={BOARD}
      name="bouton"
      use={{ path: "home.html", at: 7 }}
      otherwise={<p>Texte</p>}
    />,
    { queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })) },
  );
  expect(await screen.findByText(t("design.component.loadError"))).toBeTruthy();
  expect(screen.queryAllByText("Texte")).toHaveLength(0);
});

it("DSG-12: changes every screen at once, says who keeps its own, and takes it back", async () => {
  const posted = render([bouton], undefined, {
    ...changed,
    "POST /api/v1/design-changes/{id}/undo": () => ({
      data: success({ files: ["parts/bouton.html"], kept: [] }),
    }),
  });
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", {
      name: t("design.component.where.everywhere", { count: 1 }),
    }),
  );
  expect(await screen.findByText(t("design.component.keeps", { count: 1 }))).not.toBeNull();
  await choose(user, "Variante", "discret");
  await user.click(await screen.findByRole("button", { name: t("design.component.undo") }));
  expect(await screen.findByText(t("design.undo.done", { count: 1, kept: 0 }))).not.toBeNull();
  expect(posted()[0]).toEqual({
    where: "everywhere",
    sha256: SHA,
    settings: { variante: "discret" },
  });
});

it("DSG-12: shows a use as its file is, once what was sent was read again and undone", async () => {
  // Written, its file is another; undone, the one it was.
  let file: ComponentDetailDTO = detail;
  const [use] = detail.uses;
  if (!use) throw new Error("A use is set");
  const posted = render([bouton], undefined, {
    "GET /api/v1/boards/{id}/components/{name}": () => ({ data: success(file) }),
    "POST /api/v1/boards/{id}/components/{name}/changes": () => {
      file = { ...detail, uses: [{ ...use, sha256: LEFT, settings: { variante: "discret" } }] };
      return { data: success({ id: CHANGE, files: ["home.html"], sha256: LEFT }) };
    },
    "POST /api/v1/design-changes/{id}/undo": () => {
      file = detail;
      return { data: success({ files: ["home.html"], kept: [] }) };
    },
  });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: t("design.component.where.here") }));
  await choose(user, "Variante", "discret");
  await user.click(await screen.findByRole("button", { name: t("design.component.undo") }));
  await screen.findByText(t("design.undo.done", { count: 1, kept: 0 }));
  await waitFor(() =>
    expect(screen.getByRole("combobox", { name: "Variante" }).textContent).toBe("principal"),
  );
  await choose(user, "Variante", "discret");
  await waitFor(() => expect(posted().length).toBe(3));
  expect(posted()[2]).toMatchObject({ sha256: SHA });
});

it("DSG-12: keeps the text written when someone else changed the original first", async () => {
  render([bouton], undefined, {
    ...changed,
    "POST /api/v1/boards/{id}/components/{name}/changes": () => ({
      error: { status: 412, code: "REVISION_CHANGED", message: "changed" },
    }),
  });
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: t("design.component.original.edit") }),
  );
  const text = (await screen.findByRole("textbox", {
    name: "parts/bouton.html",
  })) as HTMLTextAreaElement;
  await user.type(text, "!");
  await user.click(
    screen.getByRole("button", { name: t("design.component.original.save", { count: 1 }) }),
  );
  expect((await screen.findByRole("alert")).textContent).toBe(t("design.component.original.since"));
  expect(text.value).toBe(`${detail.html}!`);
});

it("DSG-13: asks before another component takes the place of an original being written", async () => {
  render([bouton, component("carte-photo")], undefined, changed);
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: t("design.component.original.edit") }),
  );
  await user.type(await screen.findByRole("textbox", { name: "parts/bouton.html" }), "!");
  await user.click(screen.getByRole("button", { name: /Carte photo/ }));
  await screen.findByRole("alertdialog", { name: t("common.unsaved.title") });
});

it("DSG-13: a component added before the one open takes no place of what is typed in it", async () => {
  const components = [bouton];
  const queryClient = signedInCache(profile({ activeOrganizationId: ORGANIZATION_A }));
  render(components, undefined, changed, queryClient);
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: t("design.component.original.edit") }),
  );
  await user.type(await screen.findByRole("textbox", { name: "parts/bouton.html" }), "!");
  components.unshift(component("avis"));
  await act(() => queryClient.invalidateQueries());
  await screen.findByRole("button", { name: /Avis/ });
  const text = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "parts/bouton.html" });
  expect(text.value).toBe(`${detail.html}!`);
});

it("DSG-12: words typed for one use stay when the write is refused", async () => {
  const { promise: left, resolve: answer } = Promise.withResolvers<void>();
  const posted = render([bouton], undefined, {
    ...changed,
    "POST /api/v1/boards/{id}/components/{name}/changes": async () => {
      await left;
      return { error: { code: "REVISION_CHANGED", status: 412, message: "refused" } };
    },
  });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: t("design.component.where.here") }));
  const box = () => screen.findByRole("textbox", { name: t("design.component.words") });
  await user.clear(await box());
  await user.type(await box(), "Une phrase longue{Enter}");
  await user.tab();
  // Not disabled while it is written: the browser would drop the focus of the one just set.
  const setting = screen.getByRole("combobox", { name: "Variante" });
  await waitFor(() => expect(setting.getAttribute("aria-readonly")).toBe("true"));
  expect(setting.hasAttribute("disabled")).toBe(false);
  answer();
  await waitFor(() => expect(posted().length).toBe(1));
  await waitFor(async () => expect((await box()).hasAttribute("readonly")).toBe(false));
  expect((await box()).getAttribute("value")).toBe("Une phrase longue");
});

it("DSG-12: offers no change to who may only look", async () => {
  render([bouton]);
  await screen.findByRole("article", { name: "Bouton" });
  expect(
    screen.queryAllByRole("button", { name: t("design.component.original.edit") }).length,
  ).toBe(0);
  expect(screen.queryAllByRole("button", { name: t("design.component.where.here") }).length).toBe(
    0,
  );
});

it("DSG-10: opens the first, with the screens that show it", async () => {
  render([bouton, component("carte-photo")]);
  const open = await screen.findByRole("article", { name: "Bouton" });
  expect(within(open).getByRole("link", { name: "Accueil" }).getAttribute("href")).toContain(
    `screen=${PAGE}`,
  );
  expect(screen.getByRole("button", { current: true }).textContent).toContain("Bouton");
});

it("DSG-10: writes the use tried, a default left out", async () => {
  render([bouton]);
  const user = userEvent.setup();
  expect(await screen.findByText("<cb-bouton>Bouton</cb-bouton>")).not.toBeNull();
  await user.click(screen.getByRole("combobox", { name: "Variante" }));
  await user.click(await screen.findByRole("option", { name: "discret" }));
  const words = screen.getByRole("textbox", { name: t("design.component.words") });
  await user.clear(words);
  await user.type(words, "a < b");
  expect(
    await screen.findByText('<cb-bouton variante="discret">a &lt; b</cb-bouton>'),
  ).not.toBeNull();
});

it("finds a name whatever its accents, and says when none has it", async () => {
  render([bouton, component("tete-de-page")]);
  const search = await screen.findByRole("searchbox");
  await userEvent.type(search, "tête");
  expect(screen.queryAllByRole("button", { name: /Bouton/ }).length).toBe(0);
  expect(screen.getByRole("button", { name: /Tete de page/ })).not.toBeNull();
  await userEvent.type(search, "zz");
  expect(screen.getByText(t("design.components.none.description"))).not.toBeNull();
});

it("says what a component is when the board has none", async () => {
  render([]);
  expect(await screen.findByText(t("design.components.empty.title"))).not.toBeNull();
});

it("says when the one named is gone", async () => {
  render([bouton], "ancien");
  expect(await screen.findByText(t("design.components.gone"))).not.toBeNull();
});

it("says what is wrong in the component's file", async () => {
  render([component("nav", { faults: [{ component: "parts/logo.html", fault: "missing" }] })]);
  expect(await screen.findByText(/^parts\/logo\.html/)).not.toBeNull();
});

it("sizes the frame by its own page alone, within bounds", async () => {
  render([bouton]);
  const frame = (await screen.findByTitle(
    t("design.component.gallery", { name: "Bouton" }),
  )) as HTMLIFrameElement;
  expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
  const say = (source: MessageEventSource | null, height: unknown) =>
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", { source, data: { boardyGallery: height } }),
      );
    });
  say(window, 900);
  expect(frame.style.height).toBe("120px");
  say(frame.contentWindow, 900);
  await waitFor(() => expect(frame.style.height).toBe("900px"));
  say(frame.contentWindow, 1e9);
  await waitFor(() => expect(frame.style.height).toBe("2400px"));
});

it("DSG-16: says where the repository holds a component, and refuses what is no file", async () => {
  const posted = render([bouton], "bouton", changed);
  const user = userEvent.setup();
  const file = await screen.findByLabelText(t("design.component.repository.file"));
  await user.type(file, "notes.md");
  await user.type(screen.getByLabelText(t("design.component.repository.name")), "Button");
  const save = screen.getByRole("button", { name: t("design.component.repository.save") });
  await user.click(save);
  expect((await screen.findByRole("alert")).textContent).toBe(
    t("design.component.repository.refused"),
  );
  await user.clear(file);
  await user.type(file, "src/ui/button.tsx");
  await user.click(save);
  await waitFor(() => expect(posted().length).toBe(1));
  expect(posted()[0]).toEqual({
    where: "code",
    sha256: SHA,
    code: { file: "src/ui/button.tsx", name: "Button" },
  });
});

it("DSG-10: the board's panel draws each component from its own page, at rest and by itself", async () => {
  installApi({
    "GET /api/v1/boards/{id}/components": () => ({
      data: success({ components: [bouton, component("pied")] }),
    }),
  });
  const chosen: string[] = [];
  renderWithProviders(
    <ComponentsTab boardId={BOARD} drawn onChoose={(name) => chosen.push(name)} />,
    { queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })) },
  );
  // Its frame, then its name, told whole under the pointer where the tile cuts it.
  const frame = (await screen.findAllByTitle("Bouton"))[0] as HTMLIFrameElement;
  expect(frame.getAttribute("src")).toBe(`${bouton.url}#alone`);
  expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
  const say = (cell: unknown) =>
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", { data: { boardyCell: cell }, source: frame.contentWindow }),
      );
    });
  // As large as its tile holds, and never so small, whatever its page says, that the tile shows.
  say([232, 40]);
  expect(frame.style.transform).toEndWith("scale(0.5)");
  for (const wild of [[1e9, 1e9], ["x", 2], null, [-1, 4]]) say(wild);
  expect(frame.style.transform).toEndWith("scale(0.2)");
  await userEvent.click(
    screen.getByRole("button", { name: t("design.components.shown", { name: "Pied", count: 0 }) }),
  );
  expect(chosen).toEqual(["pied"]);
});

function sheet(components: ComponentDTO[], canEdit = true) {
  installApi({
    "GET /api/v1/boards/{id}/components": () => ({ data: success({ components }) }),
    ...changed,
  });
  const asked: string[] = [];
  renderWithProviders(
    <ComponentSheet
      boardId={BOARD}
      name="bouton"
      canEdit={canEdit}
      keep={keepingDesign().keep}
      onScreen={({ id }) => asked.push(id)}
      onPage={() => asked.push("page")}
      onClose={() => asked.push("close")}
    />,
    { queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })) },
  );
  return asked;
}

it("DSG-23: over the board, a component is set everywhere first, and leads to its screens", async () => {
  const user = userEvent.setup();
  const asked = sheet([bouton]);
  const everywhere = { name: t("design.component.where.everywhere", { count: 1 }) };
  expect((await screen.findByRole("button", everywhere)).getAttribute("aria-pressed")).toBe("true");
  await user.click(screen.getByRole("button", { name: "Accueil" }));
  await user.click(screen.getByRole("button", { name: t("design.component.page") }));
  await user.click(screen.getByRole("button", { name: t("design.component.close") }));
  expect(asked).toEqual([PAGE, "page", "close"]);
});

it("DSG-23: who may only read a board sees where a component shows, and none of its settings", async () => {
  sheet([bouton], false);
  await screen.findByRole("button", { name: "Accueil" });
  expect(screen.queryByRole("region", { name: t("design.component.settings") })).toBeNull();
});

it("DSG-23: a component taken off the board meanwhile says so", async () => {
  sheet([component("carte")]);
  await screen.findByText(t("design.components.gone"));
});

it("DSG-23: one use of a component leads to the component itself", async () => {
  installApi({
    "GET /api/v1/boards/{id}/components": () => ({ data: success({ components: [bouton] }) }),
    ...changed,
  });
  let opened = 0;
  renderWithProviders(
    <ComponentSettings
      boardId={BOARD}
      name="bouton"
      use={{ path: "home.html", at: 7 }}
      onOpen={() => {
        opened++;
      }}
    />,
    { queryClient: signedInCache(profile({ activeOrganizationId: ORGANIZATION_A })) },
  );
  await userEvent
    .setup()
    .click(await screen.findByRole("button", { name: t("design.component.open") }));
  expect(opened).toBe(1);
});
