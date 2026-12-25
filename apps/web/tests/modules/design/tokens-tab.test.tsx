import { expect, it } from "bun:test";
import { designKeys } from "@app/data/modules/design/keys";
import type { DesignSurveyDTO, DesignTokensDTO } from "@app/types/modules/design/dto";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ComponentProps, useState } from "react";
import { TokensTab } from "@/modules/design/components/tokens-tab";
import { type ApiAnswers, installApi, kept, success } from "../../helpers/api";
import { ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { keepingDesign } from "../../helpers/keep-design";
import { asWritten, messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const l = (key: string, values?: Record<string, string | number>) =>
  t(`design.tokens.${key}`, values);
const BOARD = "00000000-0000-4000-8000-0000000000b1";
const PAGE = "00000000-0000-4000-8000-0000000000c1";
const CHANGE = "00000000-0000-4000-8000-0000000000d1";
const SHA = "a".repeat(64);
const NEXT = "b".repeat(64);

const espace = { name: "--espace", kind: "spacing", value: "8px", themes: {} } as const;
const sheet = (more: Partial<DesignTokensDTO> = {}): DesignTokensDTO => ({
  sha256: SHA,
  editable: true,
  themes: ["sombre"],
  tokens: [
    { name: "--encre", kind: "color", value: "#10241b", themes: { sombre: "#f4f1e8" } },
    espace,
  ],
  ...more,
});

const survey = (color: number): DesignSurveyDTO => ({
  files: ["accueil.html"],
  beyond: [],
  distinct: { color, size: 2, radius: 0 },
  groups: [],
  blocks: [],
  last: null,
});

function Tab({
  asked,
  ...props
}: Omit<ComponentProps<typeof TokensTab>, "open" | "onOpen"> & { asked: string | null }) {
  const [token, setToken] = useState(asked);
  return <TokensTab {...props} open={token} onOpen={setToken} />;
}

function open(
  answers: ApiAnswers = {},
  data = sheet(),
  canEdit = true,
  shown = true,
  asked: string | null = null,
) {
  const calls = installApi({
    "GET /api/v1/boards/{id}/design-tokens": () => ({ data: success(data) }),
    "GET /api/v1/boards/{id}/design-preview": () => ({
      data: success({
        document: "<!doctype html><title>Accueil</title>",
        shell: "about:blank",
        base: "https://files.test/",
        sheet: true,
        w: 1200,
        h: 800,
      }),
    }),
    "GET /api/v1/boards/{id}/design-survey": () => ({ data: success(survey(4)) }),
    ...answers,
  });
  const queryClient = signedInCache(profile({ activeOrganizationId: ORGANIZATION_A }));
  const tab = (shown: boolean, file = "accueil.html") => (
    <Tab
      asked={asked}
      boardId={BOARD}
      pageId={PAGE}
      file={file}
      canEdit={canEdit}
      keep={keepingDesign().keep}
      shown={shown}
      onStarted={() => {}}
      onSurvey={() => {}}
    />
  );
  const view = renderWithProviders(tab(shown), { queryClient });
  return Object.assign(calls, {
    hide: (file: string) => view.rerender(tab(false, file)),
    readAgain: () => act(() => queryClient.invalidateQueries({ queryKey: designKeys.all })),
  });
}
const cell = (name: string, value: string, changed = "false") =>
  screen.findByRole("button", { name: l("cell", { name, value, changed }) });
/** What a token is worth, to write: opened from where the panel draws it. */
async function field(name: string) {
  const held = { name: l("value", { name }) };
  if (!screen.queryByRole("textbox", held))
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(`^${name}, `) }));
  return screen.findByRole("textbox", held);
}
const written = (calls: ReturnType<typeof open>) =>
  kept(calls)
    .filter((call) => call.method === "POST")
    .map((call) => call.body);

const choose = async (user: ReturnType<typeof userEvent.setup>, theme: string) =>
  user.click(await screen.findByRole("button", { name: theme }));

it("DSG-19: a theme's value is shown on a screen, then written once with the sheet it was read in", async () => {
  const calls = open({
    "POST /api/v1/boards/{id}/design-tokens/changes": () => ({
      data: success({ id: CHANGE, sha256: NEXT }),
    }),
  });
  const user = userEvent.setup();
  await choose(user, "sombre");
  const ink = await field("encre");
  expect(ink.getAttribute("value")).toBe("#f4f1e8");
  fireEvent.change(ink, { target: { value: "#ffffff" } });
  await screen.findByTitle(t("design.preview.title", { file: "accueil.html" }));
  expect(written(calls)).toEqual([]);
  await user.click(screen.getByRole("button", { name: l("save", { count: 1 }) }));
  await screen.findByText(l("saved"), asWritten);
  expect(written(calls)).toEqual([
    { sha256: SHA, theme: "sombre", values: { "--encre": "#ffffff" } },
  ]);
});

it("DSG-19: a sheet someone else wrote refuses it, and what was typed stays", async () => {
  open({
    "POST /api/v1/boards/{id}/design-tokens/changes": () => ({
      error: { code: "REVISION_CHANGED", status: 412, message: "refused" },
    }),
  });
  const user = userEvent.setup();
  fireEvent.change(await field("espace"), { target: { value: "12px" } });
  await user.click(screen.getByRole("button", { name: l("save", { count: 1 }) }));
  await screen.findByText(l("errors.REVISION_CHANGED"), asWritten);
  expect((await field("espace")).getAttribute("value")).toBe("12px");
});

it("DSG-19: a value typed goes with the sheet it was typed over, not the one read since", async () => {
  let now = sheet();
  const calls = open({
    "GET /api/v1/boards/{id}/design-tokens": () => ({ data: success(now) }),
    "POST /api/v1/boards/{id}/design-tokens/changes": () => ({
      error: { code: "REVISION_CHANGED", status: 412, message: "refused" },
    }),
  });
  const user = userEvent.setup();
  fireEvent.change(await field("espace"), { target: { value: "12px" } });
  now = sheet({ sha256: NEXT, tokens: [{ ...espace, value: "10px" }] });
  await calls.readAgain();
  // Counted: a node an assertion refuses is written out whole, for seconds.
  await waitFor(() => expect(screen.queryAllByText("encre").length).toBe(0));
  const save = () => user.click(screen.getByRole("button", { name: l("save", { count: 1 }) }));
  await save();
  await screen.findByText(l("errors.REVISION_CHANGED"), asWritten);
  // Told once, they keep their value over the sheet as it now is.
  await save();
  await waitFor(() => expect(written(calls)).toHaveLength(2));
  expect(written(calls)).toEqual([
    { sha256: SHA, theme: null, values: { "--espace": "12px" } },
    { sha256: NEXT, theme: null, values: { "--espace": "12px" } },
  ]);
});

it("DSG-19: a value typed and not saved is asked about before the page is left, and reads no screen while hidden", async () => {
  const calls = open();
  const asks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  const input = await field("espace");
  expect(asks()).toBe(false);
  fireEvent.change(input, { target: { value: "12px" } });
  const read = () => kept(calls).filter((call) => call.path.endsWith("/design-preview")).length;
  await waitFor(() => expect(read()).toBe(1));
  calls.hide("tarifs.html");
  expect(asks()).toBe(true);
  expect(screen.queryByRole("region", { name: l("effect"), hidden: true })).toBeNull();
  expect(read()).toBe(1);
  await userEvent.click(screen.getByRole("button", { name: l("drop") }));
  expect(asks()).toBe(false);
});

it("DSG-19: a value no field may hold is shown as it stands, never as a mistake", async () => {
  open(
    {},
    sheet({ tokens: [{ ...espace, name: "--photo", kind: "other", value: "url(a.webp)" }] }),
  );
  expect((await field("photo")).getAttribute("aria-invalid")).toBeNull();
});

it("DSG-19: a value that closes its declaration is never sent", async () => {
  open();
  fireEvent.change(await field("espace"), { target: { value: "8px;}body{display:none" } });
  const save = screen.getByRole("button", { name: l("save", { count: 1 }) });
  expect(save.getAttribute("aria-disabled")).toBe("true");
});

it("DSG-19: a theme is added from another, under a name none has", async () => {
  const calls = open({
    "POST /api/v1/boards/{id}/design-tokens/changes": () => ({
      data: success({ id: CHANGE, sha256: NEXT }),
    }),
  });
  const user = userEvent.setup();
  await choose(user, "sombre");
  await user.click(screen.getByRole("button", { name: l("add.open") }));
  const name = screen.getByRole("textbox", { name: l("add.name") });
  await user.type(name, "sombre");
  await screen.findByText(l("add.taken"), asWritten);
  await user.clear(name);
  await user.type(name, "nuit");
  await user.click(screen.getByRole("button", { name: l("add.submit") }));
  await waitFor(() => expect(written(calls)).toHaveLength(1));
  expect(written(calls)).toEqual([{ sha256: SHA, theme: "nuit", from: "sombre", values: {} }]);
});

it("DSG-19: who may not write the project's files reads the values alone", async () => {
  open({}, sheet({ editable: false }));
  fireEvent.click(await cell("encre", "#10241b"));
  await screen.findByText("#10241b");
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("button", { name: l("add.open") })).toBeNull();
});

it("DSG-19: each token is drawn as what it is worth, under the theme chosen", async () => {
  open(
    {},
    sheet({
      tokens: [
        { name: "--encre", kind: "color", value: "#10241b", themes: { sombre: "#f4f1e8" } },
        { name: "--lien", kind: "color", value: "var(--encre)", themes: {} },
        { name: "--text-titre", kind: "size", value: "44px", themes: {} },
        espace,
        { name: "--radius-carte", kind: "radius", value: "20px", themes: {} },
      ],
    }),
  );
  const user = userEvent.setup();
  const drawn = async (name: string, value: string) =>
    (await cell(name, value)).querySelector<HTMLElement>("[style]")?.style;
  expect((await drawn("text-titre", "44px"))?.fontSize).toBe("44px");
  expect((await drawn("espace", "8 px"))?.width).toBe("8px");
  expect((await drawn("radius-carte", "20 px"))?.borderRadius).toBe("20px");
  expect((await drawn("lien", "var(--encre)"))?.backgroundColor).toBe("#10241b");
  await choose(user, "sombre");
  expect((await drawn("lien", "var(--encre)"))?.backgroundColor).toBe("#f4f1e8");
});

it("DSG-19: values typed under a theme are kept, and said, while another one shows", async () => {
  open();
  const user = userEvent.setup();
  await choose(user, "sombre");
  fireEvent.change(await field("encre"), { target: { value: "#ffffff" } });
  await cell("encre", "#ffffff", "true");
  await user.keyboard("{Escape}");
  await choose(user, l("base"));
  await cell("encre", "#10241b");
  await choose(user, l("themeChanged", { theme: "sombre" }));
  expect((await field("encre")).getAttribute("value")).toBe("#ffffff");
});

it("DSG-19: saving one theme leaves the other's values typed over the sheet as saved", async () => {
  let now = sheet();
  const calls = open({
    "GET /api/v1/boards/{id}/design-tokens": () => ({ data: success(now) }),
    "POST /api/v1/boards/{id}/design-tokens/changes": () => {
      now = sheet({ sha256: NEXT });
      return { data: success({ id: CHANGE, sha256: NEXT }) };
    },
  });
  const user = userEvent.setup();
  await choose(user, "sombre");
  fireEvent.change(await field("encre"), { target: { value: "#ffffff" } });
  await user.keyboard("{Escape}");
  await choose(user, l("base"));
  fireEvent.change(await field("espace"), { target: { value: "12px" } });
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: l("save", { count: 1 }) }));
  await screen.findByText(l("saved"), asWritten);
  await choose(user, l("themeChanged", { theme: "sombre" }));
  await user.click(screen.getByRole("button", { name: l("save", { count: 1 }) }));
  await waitFor(() => expect(written(calls)).toHaveLength(2));
  expect(written(calls).map((one) => (one as { sha256: string }).sha256[0])).toEqual(["a", "b"]);
});

it("DSG-19: what is typed while a save is on its way stays", async () => {
  let answer = () => {};
  const waits = new Promise<void>((done) => {
    answer = done;
  });
  open({
    "POST /api/v1/boards/{id}/design-tokens/changes": async () => {
      await waits;
      return { data: success({ id: CHANGE, sha256: NEXT }) };
    },
  });
  const user = userEvent.setup();
  fireEvent.change(await field("encre"), { target: { value: "#ffffff" } });
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: l("save", { count: 1 }) }));
  fireEvent.change(await field("espace"), { target: { value: "12px" } });
  expect((await field("espace")).getAttribute("value")).toBe("12px");
  await act(async () => answer());
  await screen.findByText(l("saved"), asWritten);
  expect((await field("espace")).getAttribute("value")).toBe("12px");
});

it("DSG-19: what was typed for a theme since undone holds back nothing", async () => {
  let now = sheet();
  const calls = open({
    "GET /api/v1/boards/{id}/design-tokens": () => ({ data: success(now) }),
    "POST /api/v1/boards/{id}/design-tokens/changes": () => ({
      data: success({ id: CHANGE, sha256: NEXT }),
    }),
  });
  const user = userEvent.setup();
  await choose(user, "sombre");
  fireEvent.change(await field("encre"), { target: { value: "#ffffff" } });
  await user.keyboard("{Escape}");
  now = sheet({ sha256: "c".repeat(64), themes: [] });
  await calls.readAgain();
  await waitFor(() => expect(screen.queryByRole("button", { name: "sombre" })).toBeNull());
  fireEvent.change(await field("espace"), { target: { value: "12px" } });
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: l("save", { count: 1 }) }));
  await waitFor(() => expect(written(calls)).toHaveLength(1));
  expect(written(calls)).toMatchObject([{ sha256: "c".repeat(64), theme: null }]);
});

it("DSG-19: the tab says how many values the screens write in full, once it shows", async () => {
  const seen = open();
  await screen.findByText(l("outside", { count: 6 }), asWritten);
  await screen.findByRole("button", { name: l("see") });
  const read = (calls: ReturnType<typeof open>) =>
    kept(calls).filter(({ route }) => route.endsWith("/design-survey")).length;
  expect(read(seen)).toBe(1);
  cleanup();
  const hidden = open({}, sheet(), true, false);
  await cell("espace", "8 px");
  expect(read(hidden)).toBe(0);
  screen.getByRole("button", { name: l("survey") });
});

it("starts an empty project from the kit chosen, put on the page open", async () => {
  const calls = open(
    {
      "POST /api/v1/boards/{id}/design-kits": () => ({
        data: success({
          components: ["bouton", "champ"],
          tokens: ["--ink"],
          screens: ["systeme-couleurs.html"],
          kept: [],
        }),
      }),
    },
    sheet({ sha256: null, themes: [], tokens: [] }),
  );
  await userEvent.click(await screen.findByRole("button", { name: t("design.kits.open") }));
  const kits = await screen.findByRole("radiogroup", { name: t("design.kits.title") });
  expect(within(kits).getAllByRole("radio")).toHaveLength(3);
  await userEvent.click(within(kits).getByRole("radio", { name: t("design.kits.names.paper") }));
  await userEvent.click(screen.getByRole("button", { name: t("design.kits.start") }));
  const sent = () => calls.filter((call) => call.route === "POST /api/v1/boards/{id}/design-kits");
  await waitFor(() => expect(sent()).toHaveLength(1));
  expect(sent()[0]?.body).toEqual({
    kit: "paper",
    locale: "fr",
    pageId: PAGE,
  });
  await screen.findByText(/2 composants ajoutés\. 1 écran posé sur la page\./);
  await waitFor(() => expect(screen.queryAllByRole("radiogroup")).toHaveLength(0));
});

it("offers no kit nor import to who may not change the project", async () => {
  open({}, sheet({ sha256: null, editable: false, themes: [], tokens: [] }));
  await screen.findByText(l("empty.title"));
  expect(screen.queryAllByRole("button", { name: t("design.kits.open") })).toHaveLength(0);
  expect(screen.queryAllByRole("button", { name: l("import.open") })).toHaveLength(0);
});

it("DSG-24: offers to import tokens where there are none and where there are some", async () => {
  open({}, sheet({ sha256: null, themes: [], tokens: [] }));
  await screen.findByRole("button", { name: l("import.open") });
  cleanup();
  open();
  await screen.findByRole("button", { name: l("import.open") });
  cleanup();
  open({}, sheet({ editable: false }));
  await screen.findByRole("button", { name: /^encre, / });
  expect(screen.queryAllByRole("button", { name: l("import.open") })).toHaveLength(0);
});

it.each([
  ["over the sheet it was typed on goes with the sheet the import left", SHA, "c".repeat(64)],
  ["over one written since goes with the sheet it was typed on", NEXT, SHA],
])("DSG-24: a value typed before an import %s", async (_, read, sent) => {
  let now = SHA;
  const calls = open({
    "GET /api/v1/boards/{id}/design-tokens": () => ({ data: success(sheet({ sha256: now })) }),
    "POST /api/v1/boards/{id}/design-tokens/imports": () => ({
      data: success({
        id: null,
        sha256: now,
        added: [{ name: "--sol", kind: "color", value: "#fff", themes: {} }],
        changed: [],
        ignored: [],
        counts: { added: 1, changed: 0, ignored: 0, same: 0 },
      }),
    }),
    "POST /api/v1/boards/{id}/design-tokens/changes": () => ({
      data: success({ id: CHANGE, sha256: NEXT }),
    }),
  });
  const user = userEvent.setup();
  fireEvent.change(await field("encre"), { target: { value: "#222222" } });
  now = read;
  await calls.readAgain();
  await user.click(screen.getByRole("button", { name: l("import.open") }));
  const dialog = await screen.findByRole("dialog", { name: l("import.title") });
  fireEvent.change(within(dialog).getByRole("textbox", { name: l("import.paste") }), {
    target: { value: "--sol:#fff" },
  });
  await user.click(within(dialog).getByRole("button", { name: l("import.see") }));
  const submit = await within(dialog).findByRole("button", { name: l("import.submit") });
  now = "c".repeat(64);
  await user.click(submit);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await user.click(screen.getByRole("button", { name: l("save", { count: 1 }) }));
  await waitFor(() =>
    expect(written(calls).at(-1)).toEqual({
      sha256: sent,
      theme: null,
      values: { "--encre": "#222222" },
    }),
  );
});

it("DSG-23: a token asked for from a screen's element is open to change at once", async () => {
  open({}, sheet(), true, true, "--espace");
  const value = await screen.findByRole("textbox", { name: l("value", { name: "espace" }) });
  expect(value.getAttribute("value")).toBe("8px");
  await userEvent.setup().keyboard("{Escape}");
  await waitFor(() =>
    expect(screen.queryByRole("textbox", { name: l("value", { name: "espace" }) })).toBeNull(),
  );
});
