import { expect, it } from "bun:test";
import { designKeys } from "@app/data/modules/design/keys";
import type { ComponentDTO, DesignLibraryDTO, DesignTakenDTO } from "@app/types/modules/design/dto";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ComponentsTab } from "@/modules/design/components/components-tab";
import { type ApiAnswers, installApi, kept, success } from "../../helpers/api";
import { ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { asWritten, messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const l = (key: string, values?: Record<string, string | number>) =>
  t(`design.library.${key}`, values);
const id = (tail: string) => `00000000-0000-4000-8000-0000000000${tail}`;
const BOARD = id("b1");
const APP = id("b2");
const SITE = id("b3");
const CHANGES = [id("d1"), id("d2")];
const sha = (letter: string) => letter.repeat(64);

const component = (name: string): ComponentDTO => ({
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
});

const boards = [
  { id: APP, name: "Application", project: "Pomelo", components: 3 },
  { id: SITE, name: "Site", project: "Vitrine", components: 1 },
];
const nothing: DesignTakenDTO = {
  id: null,
  components: [],
  replaced: [],
  tokens: [],
  images: [],
  kept: [],
};

function open(library: DesignLibraryDTO, answers: ApiAnswers = {}, mayEdit = true) {
  const held: Record<string, string[]> = {
    [BOARD]: ["bouton"],
    [APP]: ["bouton", "carte", "champ"],
    [SITE]: ["pied"],
  };
  const now = { library };
  const calls = installApi({
    "GET /api/v1/boards/{id}/components": ({ path }) => ({
      data: success({ components: (held[path.split("/")[4] ?? ""] ?? []).map(component) }),
    }),
    "GET /api/v1/boards/{id}/design-library": () => ({ data: success(now.library) }),
    ...answers,
  });
  const queryClient = signedInCache(profile({ activeOrganizationId: ORGANIZATION_A }));
  renderWithProviders(
    <ComponentsTab
      boardId={BOARD}
      drawn
      start={mayEdit ? { pageId: id("c1"), onStarted: () => {} } : undefined}
      onChoose={() => {}}
    />,
    { queryClient },
  );
  return {
    written: () =>
      kept(calls)
        .filter((call) => call.method === "POST")
        .map((call) => call.body),
    become: (next: DesignLibraryDTO) => {
      now.library = next;
      return act(() => queryClient.invalidateQueries({ queryKey: designKeys.all }));
    },
  };
}

it("DSG-22: takes the components chosen on another board, those it has already left out", async () => {
  const { written } = open(
    { boards, changed: [] },
    {
      "POST /api/v1/boards/{id}/design-library": () => ({
        data: success({ ...nothing, components: ["carte", "champ"], tokens: ["--encre"] }),
      }),
    },
  );
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: l("open") }));
  const dialog = await screen.findByRole("dialog");
  const mine = await within(dialog).findByRole("checkbox", { name: /^Bouton/ });
  expect(mine.getAttribute("aria-disabled")).toBe("true");
  await user.click(mine);
  const take = (count: number) =>
    within(dialog).getByRole("button", { name: l("take", { count }) });
  expect(take(0).getAttribute("aria-disabled")).toBe("true");
  await user.click(within(dialog).getByRole("checkbox", { name: "Champ" }));
  expect(take(1).getAttribute("aria-disabled")).toBeNull();
  await user.click(within(dialog).getByRole("button", { name: l("all") }));
  await user.click(take(2));
  await screen.findByText(/2 composants ajoutés\. 1 jeton ajouté\./);
  expect(written()).toEqual([{ from: APP, components: [{ name: "carte" }, { name: "champ" }] }]);
  await waitFor(() => expect(screen.queryAllByRole("dialog")).toHaveLength(0));
});

it("DSG-22: shows the components of the board chosen, by its project", async () => {
  open({ boards, changed: [] });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: l("open") }));
  await screen.findByRole("checkbox", { name: "Carte" });
  await user.click(screen.getByRole("combobox", { name: l("board") }));
  expect(await screen.findByText("Vitrine")).not.toBeNull();
  await user.click(await screen.findByRole("option", { name: "Site" }));
  await screen.findByRole("checkbox", { name: "Pied" });
  expect(screen.queryAllByRole("checkbox")).toHaveLength(1);
});

it("DSG-22: says why nothing was taken, to who may not change the project", async () => {
  open(
    { boards, changed: [] },
    {
      "POST /api/v1/boards/{id}/design-library": () => ({
        error: { status: 403, code: "FORBIDDEN", message: "" },
      }),
    },
  );
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: l("open") }));
  await user.click(await screen.findByRole("checkbox", { name: "Carte" }));
  await user.click(screen.getByRole("button", { name: l("take", { count: 1 }) }));
  await screen.findByText(l("errors.FORBIDDEN"), asWritten);
});

it("DSG-22: offers nothing to who only looks, nor while no other board holds any", async () => {
  open({ boards, changed: [] }, {}, false);
  await screen.findByRole("button", { name: /^Bouton, / });
  expect(screen.queryAllByRole("button", { name: l("open") })).toHaveLength(0);
});

const changed: DesignLibraryDTO["changed"] = [
  { name: "carte", sha256: sha("a"), edited: false, from: { id: APP, name: "Application" } },
  { name: "champ", sha256: sha("b"), edited: true, from: { id: APP, name: "Application" } },
  { name: "pied", sha256: sha("c"), edited: false, from: { id: SITE, name: "Site" } },
];

it("DSG-22: brings the originals changed level, but for one changed here too, and gives them back", async () => {
  const left = [...CHANGES];
  const { written } = open(
    { boards, changed },
    {
      "POST /api/v1/boards/{id}/design-library": ({ body }) => ({
        data: success({
          ...nothing,
          id: left.shift() ?? null,
          replaced: (body as { components: { name: string }[] }).components.map((one) => one.name),
        }),
      }),
      "POST /api/v1/design-changes/{id}/undo": () => ({
        data: success({ files: ["parts/carte.html"], kept: [] }),
      }),
    },
  );
  const user = userEvent.setup();
  expect(await screen.findByText(l("changes.told", { count: 3 }))).not.toBeNull();
  await user.click(screen.getByRole("button", { name: l("changes.open") }));
  const mine = await screen.findByRole("checkbox", { name: /^Champ/ });
  expect(mine.getAttribute("aria-checked")).toBe("false");
  expect(screen.getByText(l("changes.edited"), asWritten)).not.toBeNull();
  await user.click(screen.getByRole("button", { name: l("changes.update", { count: 2 }) }));
  await screen.findByText(l("changes.done", { count: 2 }));
  expect(written()).toEqual([
    { from: APP, components: [{ name: "carte", over: sha("a") }] },
    { from: SITE, components: [{ name: "pied", over: sha("c") }] },
  ]);
  await user.click(screen.getByRole("button", { name: l("changes.undo") }));
  await waitFor(() => expect(written()).toHaveLength(4));
});

it("DSG-22: lets go of a component written again since it was chosen", async () => {
  const { become } = open({ boards, changed });
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: l("changes.open") }));
  await user.click(await screen.findByRole("checkbox", { name: /^Champ/ }));
  expect(screen.getByRole("button", { name: l("changes.update", { count: 3 }) })).not.toBeNull();
  await become({
    boards,
    changed: changed.map((one) => (one.name === "carte" ? { ...one, sha256: sha("e") } : one)),
  });
  await screen.findByRole("button", { name: l("changes.update", { count: 2 }) });
  expect(screen.getByRole("checkbox", { name: /^Carte/ }).getAttribute("aria-checked")).toBe(
    "false",
  );
});
