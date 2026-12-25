import { expect, it } from "bun:test";
import type { ScreenTreeNodeDTO } from "@app/types/modules/screens/dto";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { PageSteps } from "@/modules/boards/components/element-steps";
import type { PageLines } from "@/modules/boards/components/layers-tab";
import { LeftPanel } from "@/modules/boards/components/left-panel";
import { PageElements } from "@/modules/boards/components/page-elements";
import { useElementEdits } from "@/modules/boards/components/use-element-edits";
import { useElementPick } from "@/modules/boards/components/use-element-pick";
import { History } from "@/modules/boards/engine/history";
import { type ApiAnswers, installApi, kept, success } from "../../helpers/api";
import { ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { asWritten, messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const l = (key: string, values?: Record<string, string | number>) =>
  t(`boards.board.layers.${key}`, values);
const BOARD = "00000000-0000-4000-8000-0000000000b1";
const SCREEN = { id: "00000000-0000-4000-8000-0000000000c1", path: "accueil.html" };
const SHA = "a".repeat(64);

const node = (at: number, words: string, more: Partial<ScreenTreeNodeDTO> = {}) =>
  ({
    at,
    kind: "text",
    words,
    id: null,
    alike: [],
    children: [],
    file: { size: 1, holder: null, next: at + 1 },
    ...more,
  }) satisfies ScreenTreeNodeDTO;

/** What the page under the panel is told, and says. */
function pageOf() {
  const told: unknown[] = [];
  return {
    told,
    elements: new PageElements(),
    engine: { pickElements: (...pick: unknown[]) => void told.push(["pick", ...pick]) },
    hover: (...at: unknown[]) => void told.push(["hover", ...at]),
  };
}

const LINES: PageLines = {
  page: { id: BOARD, name: "Page 1", nodes: [], screens: [] },
  selection: [],
  onShow: () => {},
  onLock: () => {},
};

function Panel({
  canEdit = true,
  page,
  lines = LINES,
}: {
  canEdit?: boolean | undefined;
  page: ReturnType<typeof pageOf>;
  lines?: PageLines;
}) {
  const { elements, engine } = page;
  const [steps] = useState(() => new PageSteps(new History("page")));
  const { pick, choose, landing } = useElementPick(BOARD, {
    engine,
    elements,
    steps,
    screen: SCREEN,
    isLayered: true,
  });
  const edits = useElementEdits(BOARD, { steps, landing });
  return (
    <LeftPanel
      hidden={false}
      tab="layers"
      onTab={() => {}}
      edits={edits}
      screen={SCREEN}
      canEdit={canEdit}
      pick={pick}
      onPick={choose}
      elements={elements}
      onHover={page.hover}
      lines={lines}
      onClose={() => {}}
      components={null}
      tokens={() => null}
    />
  );
}

async function open(nodes: ScreenTreeNodeDTO[], canEdit?: boolean, more: ApiAnswers = {}) {
  const calls = installApi({
    "GET /api/v1/boards/{id}/screens/{path}/tree": () => ({
      data: success({ path: SCREEN.path, sha256: SHA, nodes }),
    }),
    ...more,
  });
  const page = pageOf();
  const queryClient = signedInCache(profile({ activeOrganizationId: ORGANIZATION_A }));
  renderWithProviders(<Panel canEdit={canEdit} page={page} />, { queryClient });
  const tree = await screen.findByRole("tree");
  // The strict mode's first mount leaves as it comes.
  page.told.length = 0;
  return { calls, page, tree, queryClient };
}
const refused = (code: "REVISION_CHANGED" | "CONFLICT", status: number) =>
  ({
    "POST /api/v1/boards/{id}/screens/{path}/edits": () => ({
      error: { code, status, message: "refused" },
    }),
  }) satisfies ApiAnswers;
const edits = (calls: Awaited<ReturnType<typeof open>>["calls"]) =>
  kept(calls).filter((call) => call.path.endsWith("/edits"));

it("BRD-55: walks 2,000 elements by the keys, a few lines drawn, and picks the one under them", async () => {
  const { tree } = await open(Array.from({ length: 2000 }, (_, at) => node(at, `Ligne ${at}`)));
  expect(within(tree).getAllByRole("treeitem").length).toBeLessThan(60);
  fireEvent.keyDown(tree, { key: "End" });
  const last = within(tree).getByRole("treeitem", {
    name: l("line", { kind: t("common.element.text"), name: "Ligne 1999" }),
  });
  expect(tree.getAttribute("aria-activedescendant")).toBe(last.id);
  expect(within(tree).getAllByRole("treeitem").length).toBeLessThan(60);
  fireEvent.keyDown(tree, { key: "Enter" });
  expect(last.getAttribute("aria-selected")).toBe("true");
});

it("BRD-55: a line pressed leaves the arrows to the tree, which shows where they are", async () => {
  const { tree } = await open([node(0, "Titre"), node(1, "Bouton")]);
  const line = (name: string) =>
    within(tree).getByRole("treeitem", {
      name: l("line", { kind: t("common.element.text"), name }),
    });
  await userEvent.click(line("Titre"));
  expect(document.activeElement?.getAttribute("role")).toBe("tree");
  await userEvent.keyboard("{ArrowDown}");
  expect(tree.getAttribute("aria-activedescendant")).toBe(line("Bouton").id);
});

it("BRD-55: who may only read has the lines without their acts", async () => {
  const { tree, calls } = await open([node(0, "Titre")], false);
  expect(within(tree).queryByRole("button", { name: l("hide") })).toBeNull();
  fireEvent.keyDown(tree, { key: "F2" });
  expect(screen.queryByLabelText(l("name"))).toBeNull();
  expect(edits(calls)).toEqual([]);
});

it("BRD-56: a name typed is written against the version shown", async () => {
  const { tree, calls } = await open([node(0, "Titre")], true, refused("REVISION_CHANGED", 412));
  fireEvent.keyDown(tree, { key: "F2" });
  const field = screen.getByLabelText(l("name"));
  fireEvent.change(field, { target: { value: " Accroche " } });
  fireEvent.keyDown(field, { key: "Enter" });
  await waitFor(() => expect(edits(calls)).toHaveLength(1));
  expect(edits(calls)[0]?.body).toEqual({
    sha256: SHA,
    edits: [{ kind: "name", at: 0, name: "Accroche" }],
  });
  // Someone wrote the file since: said, and the layers read again.
  await screen.findByText(t("common.errors.REVISION_CHANGED"), asWritten);
  await waitFor(() =>
    expect(kept(calls).filter((call) => call.path.endsWith("/tree")).length).toBeGreaterThan(1),
  );
});

it("BRD-56: a name typed and a line dragged go to the file they began in, written since or not", async () => {
  const later = "b".repeat(64);
  let shown = { sha256: SHA, nodes: [node(0, "Titre"), node(1, "Texte")] };
  const { tree, calls, queryClient } = await open([], true, {
    ...refused("REVISION_CHANGED", 412),
    "GET /api/v1/boards/{id}/screens/{path}/tree": () => ({
      data: success({ path: SCREEN.path, ...shown }),
    }),
  });
  /** An agent writes another element before those shown: each place is another's. */
  const writtenSince = async () => {
    shown = { sha256: later, nodes: [node(0, "Bandeau"), node(1, "Titre"), node(2, "Texte")] };
    await act(() => queryClient.invalidateQueries());
    await waitFor(() => expect(within(tree).getAllByRole("treeitem")).toHaveLength(3));
  };
  fireEvent.keyDown(tree, { key: "F2" });
  fireEvent.change(screen.getByLabelText(l("name")), { target: { value: "Accroche" } });
  await writtenSince();
  fireEvent.keyDown(screen.getByLabelText(l("name")), { key: "Enter" });
  await waitFor(() => expect(edits(calls)).toHaveLength(1));
  expect(edits(calls)[0]?.body).toMatchObject({ sha256: SHA, edits: [{ kind: "name", at: 0 }] });

  shown = { sha256: SHA, nodes: [node(0, "Titre"), node(1, "Texte")] };
  await act(() => queryClient.invalidateQueries());
  await waitFor(() => expect(within(tree).getAllByRole("treeitem")).toHaveLength(2));
  fireEvent.dragStart(within(tree).getByText("Titre"), { dataTransfer: {} });
  await writtenSince();
  fireEvent.drop(within(tree).getByText("Texte"));
  await waitFor(() => expect(edits(calls)).toHaveLength(2));
  expect(edits(calls)[1]?.body).toMatchObject({ sha256: SHA, edits: [{ kind: "move", at: 0 }] });
});

it("BRD-56: two lines hidden one right after the other are both written", async () => {
  const { tree, calls } = await open([node(0, "Titre"), node(1, "Texte")], true, {
    "POST /api/v1/boards/{id}/screens/{path}/edits": async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { error: { code: "CONFLICT", status: 409, message: "refused" } };
    },
  });
  const hide = within(tree).getAllByRole("button", { name: l("hide") });
  fireEvent.click(hide[0] as HTMLElement);
  await waitFor(() => expect(edits(calls)).toHaveLength(1));
  fireEvent.click(hide[1] as HTMLElement);
  await waitFor(() => expect(edits(calls)).toHaveLength(2));
});

it("BRD-56: a locked element says it is, and does not move", async () => {
  const { tree, calls } = await open(
    [node(0, "Titre", { locked: true }), node(1, "Texte")],
    true,
    refused("CONFLICT", 409),
  );
  fireEvent.keyDown(tree, { key: "ArrowDown", altKey: true });
  expect(edits(calls)).toEqual([]);
  fireEvent.click(within(tree).getAllByRole("button", { name: l("hide") })[0] as HTMLElement);
  await screen.findByText(l("isLocked"), asWritten);
});

const lines = (tree: HTMLElement) =>
  within(tree)
    .getAllByRole("treeitem")
    .filter((line) => line.getAttribute("aria-selected") === "true")
    .map((line) => line.textContent);

it("BRD-55: a line under the pointer and one picked are outlined in the page", async () => {
  const { tree, page } = await open([node(0, "Titre"), node(1, "Texte")]);
  const [, second] = within(tree).getAllByRole("treeitem");
  fireEvent.pointerEnter(second as HTMLElement);
  fireEvent.pointerLeave(tree);
  fireEvent.click(second as HTMLElement);
  expect(page.told).toEqual([
    ["hover", SHA, 1],
    ["hover", SHA, null],
    ["pick", SCREEN.id, SHA, [1]],
  ]);
});

it("BRD-55: an element pressed in the page has its line picked, opened to, and let go with it", async () => {
  const deep = node(1, "", {
    kind: "section",
    file: { size: 3, holder: 0, next: null },
    children: [node(2, "", { kind: "block", children: [node(3, "Bouton")] })],
  });
  const { tree, page } = await open([node(0, "", { kind: "section", children: [deep] })]);
  expect(lines(tree)).toEqual([]);
  expect(within(tree).queryByText("Bouton")).toBeNull();
  act(() => page.elements.tell(SCREEN.id, { sha256: SHA, hover: null, selected: [3] }));
  expect(lines(tree)).toEqual(["Bouton"]);
  // The page is not told what it said.
  expect(page.told).toEqual([]);
  act(() => page.elements.tell(SCREEN.id, { sha256: SHA, hover: null, selected: [] }));
  expect(lines(tree)).toEqual([]);
});

it("BRD-55: a page picks nothing by a place its file has not, or of another version", async () => {
  const { tree, page } = await open([node(0, "Titre"), node(1, "Texte")]);
  act(() => page.elements.tell(SCREEN.id, { sha256: SHA, hover: 900, selected: [900] }));
  expect(lines(tree)).toEqual([]);
  act(() => page.elements.tell(SCREEN.id, { sha256: "b".repeat(64), hover: 1, selected: [1] }));
  expect(lines(tree)).toEqual([]);
  // Its pick let go of in a version since replaced leaves the one made in the panel.
  fireEvent.click(within(tree).getAllByRole("treeitem")[0] as HTMLElement);
  act(() => page.elements.tell(SCREEN.id, { sha256: "b".repeat(64), hover: null, selected: [] }));
  expect(lines(tree)).toEqual(["Titre"]);
});

/** The panel over a board, which selects what its lines name. */
function PagePanel({
  page,
  nodes,
  screens,
  onLock,
}: Pick<PageLines["page"], "nodes" | "screens"> & {
  page: ReturnType<typeof pageOf>;
  onLock: PageLines["onLock"];
}) {
  const [selection, setSelection] = useState<readonly string[]>([]);
  const whole = { ...LINES.page, nodes, screens };
  return <Panel page={page} lines={{ page: whole, selection, onShow: setSelection, onLock }} />;
}

it("BRD-55: the whole page's lines select on the board, a screen's going into it, and are locked", async () => {
  installApi({
    "GET /api/v1/boards/{id}/screens/{path}/tree": () => ({
      data: success({ path: SCREEN.path, sha256: SHA, nodes: [node(0, "Titre")] }),
    }),
  });
  const page = pageOf();
  const place = { parentId: null, x: 0, y: 0, w: 100, h: 100 };
  const drawing = {
    ...{ ...place, id: "note", kind: "object", depth: 0, name: "", color: null, revision: 1 },
    object: { kind: "note", text: "Deux jours", locked: true },
  } as const satisfies PageLines["page"]["nodes"][number];
  const home = {
    ...place,
    id: SCREEN.id,
    title: "Accueil",
  } as PageLines["page"]["screens"][number];
  const locked: unknown[] = [];
  const queryClient = signedInCache(profile({ activeOrganizationId: ORGANIZATION_A }));
  renderWithProviders(
    <PagePanel
      page={page}
      nodes={[drawing]}
      screens={[home]}
      onLock={(...how) => locked.push(how)}
    />,
    { queryClient },
  );
  const line = (kind: string, name: string) =>
    screen.findByRole("treeitem", { name: l("line", { kind: l(`kinds.${kind}`), name }) });

  // The panel opens on the screen last selected; its page is one press up.
  fireEvent.click(await screen.findByRole("button", { name: l("backToPage", { name: "Page 1" }) }));
  const note = await line("text", "Deux jours");
  fireEvent.click(within(note).getByRole("button", { name: l("unlock") }));
  expect(locked).toEqual([["note", false]]);
  // Several stay a matter of the page, the first of them too; one screen alone is gone into.
  fireEvent.click(await line("screen", "Accueil"), { shiftKey: true });
  fireEvent.click(await line("text", "Deux jours"), { shiftKey: true });
  for (const [kind, name] of [
    ["screen", "Accueil"],
    ["text", "Deux jours"],
  ] as const)
    expect((await line(kind, name)).getAttribute("aria-selected")).toBe("true");
  // The last of several let go, none is selected.
  fireEvent.click(await line("text", "Deux jours"), { shiftKey: true });
  fireEvent.click(await line("screen", "Accueil"), { shiftKey: true });
  expect((await line("screen", "Accueil")).getAttribute("aria-selected")).toBe("false");
  // The view that comes takes the focus of what left with the other.
  fireEvent.click(await line("screen", "Accueil"));
  expect((await screen.findByRole("tree")).getAttribute("aria-label")).toBe(l("tree"));
  const back = screen.getByRole("button", { name: l("backToPage", { name: "Page 1" }) });
  expect(document.activeElement).toBe(back);
  await userEvent.keyboard("{Enter}");
  expect(document.activeElement).toBe(await screen.findByRole("tree", { name: l("treePage") }));
});
