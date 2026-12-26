import { afterEach, expect, it, jest } from "bun:test";
import type { StyleValues } from "@app/types/modules/screens/channel";
import type { BoardOutlineDTO } from "@app/types/modules/screens/dto";
import type { ScreenEdit, TakeBackInput } from "@app/types/modules/screens/inputs";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useEffectEvent, useState } from "react";
import { ElementPanel } from "@/modules/boards/components/element-panel";
import { PageSteps } from "@/modules/boards/components/element-steps";
import type { ElementPick } from "@/modules/boards/components/layer-rows";
import { PageElements } from "@/modules/boards/components/page-elements";
import { useElementEdits } from "@/modules/boards/components/use-element-edits";
import { useElementPick } from "@/modules/boards/components/use-element-pick";
import { useLayers } from "@/modules/boards/components/use-layers";
import { History } from "@/modules/boards/engine/history";
import { type ApiAnswers, installApi, kept, success } from "../../helpers/api";
import { ORGANIZATION_A, profile, signedInCache } from "../../helpers/fixtures";
import { asWritten, messageOf, renderWithProviders } from "../../helpers/render";

const t = messageOf();
const e = (key: string, values?: Record<string, string | number>) =>
  t(`boards.board.element.${key}`, values);
const BOARD = "00000000-0000-4000-8000-0000000000b1";
const PROJECT = "00000000-0000-4000-8000-0000000000d1";
const SCREEN = { id: "00000000-0000-4000-8000-0000000000c1", path: "accueil.html", w: 390 };
const SHA = "a".repeat(64);
const HTML = `<body data-cb-at="0"><section data-cb-at="1" style="display:flex;gap:23px"><h1 data-cb-at="2" style="color:var(--encre);font-size:44px">Un toit</h1><p data-cb-at="3" style="font-size:44px">Et</p></section><img data-cb-at="4" src="assets/toit.png"></body>`;

afterEach(() => jest.useRealTimers());

function Panel({
  nodes,
  other,
  elements,
  tried,
  asked,
}: {
  nodes: ElementPick["nodes"];
  other: Partial<ElementPick>;
  elements: PageElements;
  tried: (StyleValues | null)[];
  asked: string[];
}) {
  const [steps] = useState(() => new PageSteps(new History("page")));
  const { pick, choose, hold, landing } = useElementPick(BOARD, {
    engine: null,
    elements,
    steps,
    screen: SCREEN,
    isLayered: true,
  });
  const first = useEffectEvent(() => choose({ screenId: SCREEN.id, sha256: SHA, nodes }));
  useEffect(() => first(), []);
  const edits = useElementEdits(BOARD, { steps, landing });
  const layers = useLayers(SCREEN, { pick, onPick: choose, onHover: () => {}, edits });
  const last = layers.query.data?.nodes.at(-1);
  const board = { undo: async () => {}, redo: async () => {} };
  const undo = () => {
    const take = edits.takeBack();
    return steps.undo(board, async (step) =>
      "path" in step && !("asked" in step) ? take(step) : null,
    );
  };
  return (
    <>
      <button type="button" onClick={() => void undo()}>
        annuler
      </button>
      <button type="button" onClick={() => pick && choose({ ...pick, ...other })}>
        autre
      </button>
      <button type="button" onClick={() => pick && choose({ ...pick, nodes })}>
        premier
      </button>
      <button type="button" onClick={() => last && layers.hide(last)}>
        cacher le dernier
      </button>
      {pick ? (
        <ElementPanel
          edits={edits}
          steps={steps}
          projectId={PROJECT}
          screen={SCREEN}
          pick={pick}
          onPick={choose}
          onType={hold}
          settings={({ name, path, at }) => <p>{`${name} ${path} ${at}`}</p>}
          onPreview={(_, values) => tried.push(values)}
          onToken={(name) => asked.push(name)}
        />
      ) : null}
    </>
  );
}
/** What « autre », beside the panel, picks, as a press in the page does. */
const OTHER: Partial<ElementPick> = { nodes: [{ at: 3, kind: "text", words: "Et" }] };

const tokens = (editable: boolean): ApiAnswers => ({
  "GET /api/v1/boards/{id}/design-tokens": () => ({
    data: success({
      sha256: null,
      editable,
      themes: [],
      tokens: [
        { name: "--encre", kind: "color" as const, value: "#10241b", themes: {} },
        { name: "--espace-l", kind: "spacing" as const, value: "24px", themes: {} },
      ],
    }),
  }),
});

async function open(
  nodes: ElementPick["nodes"],
  html = HTML,
  more: ApiAnswers = {},
  other = OTHER,
) {
  const calls = installApi({
    "GET /api/v1/boards/{id}/screens/{path}": () => ({
      data: success({ path: SCREEN.path, sha256: SHA, html, revision: 1 }),
    }),
    "GET /api/v1/boards/{id}/screens/{path}/tree": () => ({
      data: success({ path: SCREEN.path, sha256: SHA, nodes: [] }),
    }),
    ...tokens(false),
    "GET /api/v1/boards/{id}/outline": () => ({
      data: success({
        boardId: BOARD,
        projectId: PROJECT,
        name: "Maquettes",
        screens: [],
        parts: [{ path: "parts/nav.html", sha256: SHA, usedBy: [] }],
        variables: { path: "variables.css", sha256: null },
        assets: [
          {
            path: "assets/toit.png",
            sha256: SHA,
            size: 1,
            url: "https://screens.test/toit.png",
            used: true,
          },
        ],
        asOf: "2026-12-23T10:00:00.000Z",
        changes: null,
      } satisfies BoardOutlineDTO),
    }),
    "POST /api/v1/boards/{id}/screens/{path}/edits": () => ({
      error: { code: "REVISION_CHANGED", status: 412, message: "refused" },
    }),
    ...more,
  });
  const tried: (StyleValues | null)[] = [];
  const asked: string[] = [];
  const queryClient = signedInCache(profile({ activeOrganizationId: ORGANIZATION_A }));
  const elements = new PageElements();
  renderWithProviders(
    <Panel nodes={nodes} other={other} elements={elements} tried={tried} asked={asked} />,
    { queryClient },
  );
  await screen.findByRole("heading", { level: 2 });
  // The strict mode's first mount leaves as it comes.
  tried.length = 0;
  const sent = () =>
    kept(calls)
      .filter((call) => call.path.endsWith("/edits"))
      .map((call) => (call.body as { edits: unknown[] }).edits);
  const outlines = () => kept(calls).filter((call) => call.path.endsWith("/outline")).length;
  /** The page says what is selected in it. */
  const says = (sha256: string, selected: number[]) =>
    act(() => elements.tell(SCREEN.id, { sha256, hover: null, selected }));
  return { sent, outlines, tried, asked, says, queryClient };
}
/** The API's answer to a change of the screen, which left the version `undo` names. */
const written = (undo: TakeBackInput) => ({
  data: success({
    id: SCREEN.id,
    boardId: BOARD,
    pageId: PROJECT,
    parentId: null,
    path: SCREEN.path,
    title: "Accueil",
    sha256: undo.sha256,
    size: 1,
    x: 0,
    y: 0,
    w: SCREEN.w,
    h: 844,
    url: "https://screens.test/accueil.html",
    image: { small: null, large: null, drawnAt: null, drawing: true },
    warnings: [],
    missingParts: [],
    writtenAt: "2026-12-23T10:00:00.000Z",
    writtenByAgent: false,
    version: 2,
    revision: 2,
    undo,
  }),
});
const TITLE = [{ at: 2, kind: "title" as const, words: "Un toit" }];
const BLOCK = [{ at: 1, kind: "section" as const, words: "" }];
const field = (name: string) => screen.getByLabelText<HTMLInputElement>(e(`properties.${name}`));

it("BRD-57: a text shows its words first, a token by its name, and writes what is typed", async () => {
  const { sent } = await open(TITLE);
  await waitFor(() => expect(field("color").value).toBe("encre"));
  const words = screen.getByLabelText(e("words"));
  expect((words as HTMLTextAreaElement).value).toBe("Un toit");
  expect(words.compareDocumentPosition(field("font-size"))).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  fireEvent.change(words, { target: { value: "Deux toits" } });
  fireEvent.blur(words);
  await waitFor(() => expect(sent()).toEqual([[{ kind: "text", at: 2, text: "Deux toits" }]]));
});

it("BRD-57: a weight said by a variable shows by its name, as every value does", async () => {
  await open(TITLE, HTML.replace("44px", "44px;font-weight:var(--graisse-titre)"));
  await waitFor(() => expect(field("color").value).toBe("encre"));
  expect(field("font-weight").textContent).toBe("graisse-titre");
});

it("BRD-57: a size set as the words are left is read against the version the words made", async () => {
  const undo = { sha256: "b".repeat(64), start: 0, end: 0, text: "x", seal: "s" };
  const read: string[] = [];
  await open(TITLE, HTML, {
    "POST /api/v1/boards/{id}/screens/{path}/edits": (call) => {
      read.push((call.body as { sha256: string }).sha256);
      return written(undo);
    },
  });
  const words = screen.getByLabelText(e("words"));
  fireEvent.change(words, { target: { value: "Deux toits" } });
  fireEvent.blur(words);
  fireEvent.change(field("font-size"), { target: { value: "50" } });
  fireEvent.keyDown(field("font-size"), { key: "Enter" });
  await waitFor(() => expect(read).toEqual([SHA, undo.sha256]));
});

it("BRD-57: words refused stay typed in their field", async () => {
  const { sent } = await open(TITLE);
  const words = screen.getByLabelText<HTMLTextAreaElement>(e("words"));
  fireEvent.change(words, { target: { value: "Deux toits" } });
  fireEvent.blur(words);
  await waitFor(() => expect(sent()).toHaveLength(1));
  await screen.findByText(t("common.errors.REVISION_CHANGED"), asWritten);
  expect(words.value).toBe("Deux toits");
});

it("BRD-57: words asked for twice, by the keyboard then the field left, are written once", async () => {
  const { sent, queryClient } = await open(TITLE);
  const words = screen.getByLabelText(e("words"));
  fireEvent.change(words, { target: { value: "Deux toits" } });
  fireEvent.keyDown(words, { key: "Enter", ctrlKey: true });
  fireEvent.blur(words);
  await waitFor(() => expect(sent()).toHaveLength(1));
  await waitFor(() => expect(queryClient.isMutating()).toBe(0));
  expect(sent()).toHaveLength(1);
});

it("BRD-57: words refused go to no other element, the one that took its place since included", async () => {
  const theirs = "c".repeat(64);
  const html = HTML.replace("Un toit", "Leur titre").replace(">Et</p>", ">Un toit</p>");
  const moved = {
    at: 3,
    id: null,
    kind: "title" as const,
    words: "Un toit",
    alike: [],
    children: [],
  };
  let rewritten = false;
  const { sent } = await open(
    TITLE,
    HTML,
    {
      "GET /api/v1/boards/{id}/screens/{path}": () => ({
        data: success({
          path: SCREEN.path,
          sha256: rewritten ? theirs : SHA,
          html: rewritten ? html : HTML,
          revision: rewritten ? 2 : 1,
        }),
      }),
      "GET /api/v1/boards/{id}/screens/{path}/tree": () => ({
        data: success({
          path: SCREEN.path,
          sha256: rewritten ? theirs : SHA,
          nodes: rewritten ? [moved] : [],
        }),
      }),
      "POST /api/v1/boards/{id}/screens/{path}/edits": () => {
        rewritten = true;
        return { error: { code: "REVISION_CHANGED", status: 412, message: "refused" } };
      },
    },
    { sha256: theirs },
  );
  const words = () => screen.getByLabelText<HTMLTextAreaElement>(e("words"));
  fireEvent.change(words(), { target: { value: "Deux toits" } });
  fireEvent.blur(words());
  await screen.findByText(t("common.errors.REVISION_CHANGED"), asWritten);
  expect(words().value).toBe("Deux toits");
  fireEvent.click(screen.getByRole("button", { name: "autre" }));
  await waitFor(() => expect(words().value).toBe("Leur titre"));
  fireEvent.blur(words());
  expect(sent()).toHaveLength(1);
});

/**
 * The screen as the API holds it, two titles on it, someone else writing in it too: its file is read
 * before its tree.
 */
function shared(other = "Un mur") {
  let titles: { words: string; size: string; hidden?: boolean }[] = [
    { words: "Un toit", size: "44px" },
    { words: other, size: "20px" },
  ];
  const state = { above: false, isDown: false, isHeld: false, read: [] as string[] };
  const versions: string[] = [];
  const sha256 = () => {
    const name = JSON.stringify([titles, state.above]);
    if (!versions.includes(name)) versions.push(name);
    return (10 + versions.indexOf(name)).toString(16).repeat(64).slice(0, 64);
  };
  sha256();
  let tree = Promise.withResolvers<void>();
  tree.resolve();
  const held: (() => void)[] = [];
  const turn = () =>
    state.isHeld ? new Promise<void>((resolve) => held.push(resolve)) : Promise.resolve();
  const first = () => (state.above ? 3 : 2);
  const undoing: (typeof titles)[] = [];
  const left = () => written({ sha256: sha256(), start: 0, end: 0, text: "x", seal: "s" });
  const answers: ApiAnswers = {
    "GET /api/v1/boards/{id}/screens/{path}": () => {
      if (state.isDown) return { error: { code: "INTERNAL_ERROR", status: 500, message: "down" } };
      const lines = titles.map(
        ({ words, size }, i) =>
          `<h1 data-cb-at="${first() + i}" style="font-size:${size}">${words}</h1>`,
      );
      const above = state.above ? '<p data-cb-at="2">Bandeau</p>' : "";
      return {
        data: success({
          path: SCREEN.path,
          sha256: sha256(),
          html: `<body data-cb-at="0"><section data-cb-at="1">${above}${lines.join("")}</section></body>`,
          revision: 1,
        }),
      };
    },
    "GET /api/v1/boards/{id}/screens/{path}/tree": async () => {
      await tree.promise;
      const nodes = titles.map(({ words }, i) => ({
        at: first() + i,
        id: null,
        kind: "title" as const,
        // Cut short, as the API names a line.
        words: words.slice(0, 24),
        alike: [],
        children: [],
      }));
      return { data: success({ path: SCREEN.path, sha256: sha256(), nodes }) };
    },
    "POST /api/v1/boards/{id}/screens/{path}/edits": async (call) => {
      await turn();
      const { sha256: against, edits } = call.body as { sha256: string; edits: ScreenEdit[] };
      state.read.push(against);
      if (against !== sha256())
        return { error: { code: "REVISION_CHANGED", status: 412, message: "refused" } };
      undoing.push(titles);
      for (const edit of edits)
        titles = titles.flatMap((title, i) => {
          if (edit.at !== first() + i) return title;
          if (edit.kind === "remove") return [];
          if (edit.kind === "text") return { ...title, words: edit.text };
          if (edit.kind === "hide") return { ...title, hidden: edit.hidden };
          if (edit.kind === "add") return [title, { words: NEW, size: "16px" }];
          const size = edit.kind === "style" ? edit.values["font-size"] : null;
          return size ? { ...title, size } : title;
        });
      return left();
    },
    "POST /api/v1/boards/{id}/screens/{path}/edits/undo": async () => {
      await turn();
      titles = undoing.pop() ?? [];
      return left();
    },
  };
  return {
    state,
    answers,
    sha256,
    /** The writes on their way while `isHeld`, each answered once let go. */
    held,
    words: () => titles.map(({ words }) => words),
    size: () => titles[0]?.size,
    /** The tree is answered once let go. */
    hold: () => {
      tree = Promise.withResolvers();
      return tree.resolve;
    },
  };
}
/** The words of what is added. */
const NEW = e("add.words.title");
const wordsField = () => screen.getByLabelText<HTMLTextAreaElement>(e("words"));
const type = (text: string) => fireEvent.change(wordsField(), { target: { value: text } });
const sendWords = () => fireEvent.keyDown(wordsField(), { key: "Enter", ctrlKey: true });
const setSize = (value: string) => {
  fireEvent.change(field("font-size"), { target: { value } });
  fireEvent.keyDown(field("font-size"), { key: "Enter" });
};

it("BRD-57: words typed on while the ones before are written, or taken back, stay typed and in focus", async () => {
  const { words, answers, hold } = shared();
  const { sent, queryClient } = await open(TITLE, HTML, answers);
  const field = screen.getByLabelText<HTMLTextAreaElement>(e("words"));
  const isTyped = (text: string) => {
    expect(field.value).toBe(text);
    expect(document.activeElement === field).toBe(true);
  };
  act(() => field.focus());
  /** Typed on as `act` is under way, its file read before its tree. */
  const during = async (act: () => void, text: string) => {
    const letGo = hold();
    act();
    fireEvent.change(field, { target: { value: text } });
    await waitFor(() => expect(queryClient.isFetching()).toBe(1));
    isTyped(text);
    letGo();
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    isTyped(text);
  };
  const send = () => fireEvent.keyDown(field, { key: "Enter", ctrlKey: true });
  fireEvent.change(field, { target: { value: "Deux toits" } });
  await during(send, "Deux toits et un mur");
  await during(
    () => fireEvent.click(screen.getByRole("button", { name: "annuler" })),
    "Trois toits",
  );
  expect(words()[0]).toBe("Un toit");
  await during(send, "Trois toits ");
  fireEvent.blur(field);
  await waitFor(() => expect(field.value).toBe("Trois toits"));
  expect(sent()).toHaveLength(2);
  // Left while they are written, a blank typed since is no other text.
  fireEvent.change(field, { target: { value: "Un mur" } });
  send();
  fireEvent.change(field, { target: { value: "Un mur " } });
  fireEvent.blur(field);
  await waitFor(() => expect(queryClient.isMutating()).toBe(0));
  await waitFor(() => expect(field.value).toBe("Un mur"));
  expect(sent()).toHaveLength(3);
});

it("BRD-57: words typed follow their element through what someone else writes around it", async () => {
  const { state, words, answers, hold } = shared();
  const { queryClient } = await open(TITLE, HTML, answers);
  const field = screen.getByLabelText<HTMLTextAreaElement>(e("words"));
  act(() => field.focus());
  fireEvent.change(field, { target: { value: "Deux toits" } });
  state.above = true;
  const letGo = hold();
  void queryClient.invalidateQueries();
  await waitFor(() => expect(queryClient.isFetching()).toBe(1));
  letGo();
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  fireEvent.keyDown(field, { key: "Enter", ctrlKey: true });
  fireEvent.change(field, { target: { value: "Deux toits et un mur" } });
  await waitFor(() => expect(words()[0]).toBe("Deux toits"));
  await waitFor(() => expect(queryClient.isMutating()).toBe(0));
  expect(document.activeElement === field).toBe(true);
  expect(field.value).toBe("Deux toits et un mur");
});

it("BRD-57: words and a size written one after the other are shown until both are, never what was there before", async () => {
  const { state, held, words, size, answers } = shared();
  const { queryClient } = await open(TITLE, HTML, answers);
  const seen = () => [wordsField().value, field("font-size").value];
  state.isHeld = true;
  type("Deux toits");
  fireEvent.blur(wordsField());
  setSize("50");
  await waitFor(() => expect(held).toHaveLength(1));
  expect(seen()).toEqual(["Deux toits", "50"]);
  held[0]?.();
  await waitFor(() => expect(held).toHaveLength(2));
  expect(words()[0]).toBe("Deux toits");
  expect(seen()).toEqual(["Deux toits", "50"]);
  held[1]?.();
  await waitFor(() => expect(queryClient.isMutating()).toBe(0));
  expect(size()).toBe("50px");
  expect(seen()).toEqual(["Deux toits", "50"]);
});

it("BRD-57: a size written stays shown when its file cannot be read again, then is the file's", async () => {
  const { state, size, answers } = shared();
  const { queryClient } = await open(TITLE, HTML, answers);
  state.isDown = true;
  setSize("50");
  await waitFor(() => expect(size()).toBe("50px"));
  await waitFor(() => expect(queryClient.isMutating()).toBe(0));
  expect(field("font-size").value).toBe("50");
  state.isDown = false;
  fireEvent.click(screen.getByRole("button", { name: "annuler" }));
  await waitFor(() => expect(field("font-size").value).toBe("44"));
});

it("BRD-57: words typed back to the first ones while others are written are written too", async () => {
  const { state, held, words, answers } = shared();
  const { queryClient } = await open(TITLE, HTML, answers);
  state.isHeld = true;
  type("Deux toits");
  sendWords();
  await waitFor(() => expect(held).toHaveLength(1));
  type("Un toit");
  sendWords();
  state.isHeld = false;
  held[0]?.();
  await waitFor(() => expect(queryClient.isMutating()).toBe(0));
  expect([words()[0], wordsField().value]).toEqual(["Un toit", "Un toit"]);
});

it("BRD-57: words typed after some were written with a size go to their element, never to its twin", async () => {
  const { state, words, answers } = shared("Un toit");
  const { queryClient } = await open(TITLE, HTML, answers);
  type("Deux toits sous la même pluie");
  fireEvent.blur(wordsField());
  setSize("50");
  await waitFor(() => expect(state.read).toHaveLength(2));
  await waitFor(() => expect(queryClient.isMutating()).toBe(0));
  type("Trois toits");
  state.above = true;
  await act(() => queryClient.invalidateQueries());
  sendWords();
  await waitFor(() => expect(state.read).toHaveLength(3));
  await waitFor(() => expect(queryClient.isMutating()).toBe(0));
  expect(words()).toEqual(["Trois toits", "Un toit"]);
});

it("BRD-61: what is picked and typed while a change is taken back stays so", async () => {
  const { state, held, size, answers } = shared();
  const other = { nodes: [{ at: 3, kind: "title" as const, words: "Un mur" }] };
  const { queryClient } = await open(TITLE, HTML, answers, other);
  setSize("50");
  await waitFor(() => expect(size()).toBe("50px"));
  await waitFor(() => expect(queryClient.isMutating()).toBe(0));
  state.isHeld = true;
  fireEvent.click(screen.getByRole("button", { name: "annuler" }));
  await waitFor(() => expect(held).toHaveLength(1));
  fireEvent.click(screen.getByRole("button", { name: "autre" }));
  await waitFor(() => expect(wordsField().value).toBe("Un mur"));
  act(() => wordsField().focus());
  type("Deux murs");
  held[0]?.();
  await waitFor(() => expect(size()).toBe("44px"));
  await waitFor(() => expect(queryClient.isMutating()).toBe(0));
  expect(wordsField().value).toBe("Deux murs");
  expect(document.activeElement === wordsField()).toBe(true);
});

it("BRD-61: an element picked again while it and another are written keeps what is typed in it", async () => {
  const { state, held, answers } = shared();
  const other = { nodes: [{ at: 3, kind: "title" as const, words: "Un mur" }] };
  const { queryClient } = await open(TITLE, HTML, answers, other);
  state.isHeld = true;
  setSize("50");
  await waitFor(() => expect(held).toHaveLength(1));
  fireEvent.click(screen.getByRole("button", { name: "autre" }));
  await waitFor(() => expect(wordsField().value).toBe("Un mur"));
  setSize("30");
  fireEvent.click(screen.getByRole("button", { name: "premier" }));
  await waitFor(() => expect(wordsField().value).toBe("Un toit"));
  act(() => wordsField().focus());
  type("Un toit de plus");
  held[0]?.();
  await waitFor(() => expect(held).toHaveLength(2));
  held[1]?.();
  await waitFor(() => expect(queryClient.isMutating()).toBe(0));
  expect(wordsField().value).toBe("Un toit de plus");
  expect(document.activeElement === wordsField()).toBe(true);
});

/** The first title is picked, its page saying so, then a title added after it. */
async function added() {
  const user = userEvent.setup();
  const { sha256, answers, ...server } = shared();
  const { says, queryClient } = await open(TITLE, HTML, answers);
  says(SHA, [2]);
  await user.click(await screen.findByRole("button", { name: e("add.after") }));
  await user.click(await screen.findByRole("menuitem", { name: e("add.what.title") }));
  await waitFor(() => expect(wordsField().value).toBe(NEW));
  await waitFor(() => expect(queryClient.isMutating()).toBe(0));
  return { ...server, says: (selected: number[]) => says(sha256(), selected) };
}

it("BRD-55: a page that says again what it had, its file written since, picks nothing by it", async () => {
  const { says } = await added();
  type("Un titre à moi");
  says([2]);
  expect(wordsField().value).toBe("Un titre à moi");
  // A press in it does.
  says([4]);
  await waitFor(() => expect(wordsField().value).toBe("Un mur"));
});

it("BRD-61: a change taken back picks what it leaves, the page saying again what it had meanwhile", async () => {
  const { state, held, says } = await added();
  state.isHeld = true;
  fireEvent.click(screen.getByRole("button", { name: "annuler" }));
  await waitFor(() => expect(held).toHaveLength(1));
  says([2]);
  says([3]);
  held[0]?.();
  await waitFor(() => expect(wordsField().value).toBe("Un toit"));
});

it("BRD-55: an element pressed in a page not yet at the version written is picked once it is", async () => {
  const { state, sha256, answers } = shared();
  const { says, queryClient } = await open(TITLE, HTML, answers);
  says(SHA, [2]);
  setSize("50");
  await waitFor(() => expect(state.read).toHaveLength(1));
  await waitFor(() => expect(queryClient.isMutating()).toBe(0));
  says(SHA, [3]);
  expect(wordsField().value).toBe("Un toit");
  says(sha256(), [3]);
  await waitFor(() => expect(wordsField().value).toBe("Un mur"));
});

it("BRD-55: a page followed through two writes of someone else's keeps its element among twins", async () => {
  const { state, sha256, answers } = shared("Un toit");
  const { says, queryClient } = await open(TITLE, HTML, answers);
  says(SHA, [2]);
  state.above = true;
  await act(() => queryClient.invalidateQueries());
  // The first of the two, gone by when the layers are read.
  says("f".repeat(64), [3]);
  says(sha256(), [3]);
  await waitFor(() => expect(wordsField().value).toBe("Un toit"));
});

it("BRD-58: what is typed in an element being removed goes to no other, a twin included", async () => {
  const { state, held, answers } = shared("Un toit");
  const { queryClient } = await open(TITLE, HTML, answers);
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  state.isHeld = true;
  fireEvent.click(screen.getByRole("button", { name: e("remove") }));
  await waitFor(() => expect(held).toHaveLength(1));
  type("Deux toits");
  held[0]?.();
  await waitFor(() => expect(queryClient.isMutating()).toBe(0));
  await waitFor(() => expect(screen.queryByLabelText(e("words"))).toBeNull());
});

it("BRD-57: what is typed while another line is hidden keeps its element picked", async () => {
  const { state, held, answers } = shared();
  const { queryClient } = await open(TITLE, HTML, answers);
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  state.isHeld = true;
  fireEvent.click(screen.getByRole("button", { name: "cacher le dernier" }));
  await waitFor(() => expect(held).toHaveLength(1));
  type("Un toit de plus");
  held[0]?.();
  await waitFor(() => expect(queryClient.isMutating()).toBe(0));
  expect(wordsField().value).toBe("Un toit de plus");
});

it("BRD-58: an element is followed by the kind its file gives it, not the one it was added as", async () => {
  let above = false;
  const sha256 = () => (above ? "c".repeat(64) : SHA);
  const first = () => (above ? 3 : 2);
  const { sent, queryClient } = await open([{ at: 2, kind: "block", words: "" }], HTML, {
    "GET /api/v1/boards/{id}/screens/{path}": () => ({
      data: success({
        path: SCREEN.path,
        sha256: sha256(),
        html: `<body data-cb-at="0"><section data-cb-at="1">${above ? '<p data-cb-at="2">Bandeau</p>' : ""}<div data-cb-at="${first()}"></div><div data-cb-at="${first() + 1}"><img><img></div></section></body>`,
        revision: 1,
      }),
    }),
    "GET /api/v1/boards/{id}/screens/{path}/tree": () => {
      const node = { id: null, words: "", alike: [], children: [] };
      const nodes = [
        { ...node, at: first(), kind: "text" as const },
        { ...node, at: first() + 1, kind: "block" as const },
      ];
      return { data: success({ path: SCREEN.path, sha256: sha256(), nodes }) };
    },
  });
  await waitFor(() => expect(queryClient.isFetching()).toBe(0));
  above = true;
  await act(() => queryClient.invalidateQueries());
  fireEvent.click(await screen.findByRole("button", { name: e("remove") }));
  await waitFor(() => expect(sent()).toEqual([[{ kind: "remove", at: 3 }]]));
});

it("BRD-58: an empty block has its layout and its words, and takes what is added in it", async () => {
  const { sent } = await open(
    [{ at: 1, kind: "text", words: "" }],
    '<body data-cb-at="0"><div data-cb-at="1"></div>',
  );
  expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(t("common.element.block"));
  expect(wordsField().value).toBe("");
  fireEvent.click(within(screen.getByLabelText(e("layout"))).getByText(e("layouts.column")));
  await waitFor(() =>
    expect(sent()).toEqual([
      [{ kind: "style", at: 1, values: { display: "flex", "flex-direction": "column" } }],
    ]),
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: e("add.inside") }));
  await user.click(await screen.findByRole("menuitem", { name: e("add.what.title") }));
  await waitFor(() =>
    expect(sent()[1]).toEqual([
      { kind: "add", at: 1, where: "inside", element: { what: "title", words: NEW } },
    ]),
  );
});

it("BRD-58: an empty element its role says is an image is no block", async () => {
  await open(
    [{ at: 1, kind: "image", words: "" }],
    '<body data-cb-at="0"><div data-cb-at="1"></div>',
  );
  expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(t("common.element.image"));
});

it("BRD-61: an element removed, taken back before that is written, is picked again", async () => {
  const undo = { sha256: "b".repeat(64), start: 0, end: 0, text: "x", seal: "s" };
  const [removed, back] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const { queryClient } = await open(TITLE, HTML, {
    "POST /api/v1/boards/{id}/screens/{path}/edits": async () => {
      await removed.promise;
      return written(undo);
    },
    "POST /api/v1/boards/{id}/screens/{path}/edits/undo": async () => {
      await back.promise;
      return written({ ...undo, sha256: SHA });
    },
  });
  const isPicked = () => screen.queryByLabelText(e("words")) !== null;
  fireEvent.click(screen.getByRole("button", { name: e("remove") }));
  fireEvent.click(screen.getByRole("button", { name: "annuler" }));
  removed.resolve();
  await waitFor(() => expect(isPicked()).toBe(false));
  back.resolve();
  await waitFor(() => expect(queryClient.isMutating()).toBe(0));
  await waitFor(() => expect(isPicked()).toBe(true));
});

it("BRD-55: what is picked or let go while a change is being written stays so", async () => {
  const answers: (() => void)[] = [];
  const undo = { sha256: "b".repeat(64), start: 0, end: 0, text: "x", seal: "s" };
  const answered = {
    "POST /api/v1/boards/{id}/screens/{path}/edits": () =>
      new Promise<ReturnType<typeof written>>((resolve) => {
        answers.push(() => resolve(written(undo)));
      }),
  };
  const leave = async (by: string) => {
    const { queryClient } = await open(TITLE, HTML, answered);
    const words = screen.getByLabelText(e("words"));
    fireEvent.change(words, { target: { value: "Deux toits" } });
    fireEvent.blur(words);
    fireEvent.click(screen.getByRole("button", { name: by }));
    await waitFor(() => expect(answers).toHaveLength(1));
    answers.pop()?.();
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
  };
  await leave("autre");
  expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(t("common.element.text"));
  cleanup();
  await leave(e("close"));
  expect(screen.queryByRole("heading", { level: 2 })).toBeNull();
});

it("BRD-57: a value out of the system says so and links to its token in one press", async () => {
  const { sent } = await open(BLOCK);
  await screen.findByText(e("loose"));
  fireEvent.click(screen.getByRole("button", { name: e("useToken", { name: "24 · espace-l" }) }));
  await waitFor(() =>
    expect(sent()).toEqual([[{ kind: "style", at: 1, values: { gap: "var(--espace-l)" } }]]),
  );
  // Refused: someone wrote the file since. Said, and the value shown is the file's again.
  await screen.findByText(t("common.errors.REVISION_CHANGED"), asWritten);
  await waitFor(() => expect(field("gap").value).toBe("23"));
});

it("BRD-57: the board's whole outline is read for an image alone, never for a text", async () => {
  const text = await open(TITLE);
  await waitFor(() => expect(field("color").value).toBe("encre"));
  expect(text.outlines()).toBe(0);
  cleanup();
  const image = await open([{ at: 4, kind: "image", words: "" }]);
  await screen.findByRole("button", { name: e("replace") });
  expect(image.outlines()).toBe(1);
});

it("BRD-57: several elements show what they share, and are written together", async () => {
  const { sent } = await open([...TITLE, { at: 3, kind: "text", words: "Et" }]);
  expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(e("several", { count: 2 }));
  expect(field("font-size").value).toBe("44");
  await waitFor(() => expect(field("color").placeholder).toBe(e("mixed")));
  fireEvent.change(field("font-size"), { target: { value: "16*2" } });
  fireEvent.keyDown(field("font-size"), { key: "Enter" });
  const values = { "font-size": "32px" };
  await waitFor(() =>
    expect(sent()).toEqual([
      [
        { kind: "style", at: 2, values },
        { kind: "style", at: 3, values },
      ],
    ]),
  );
});

it("BRD-60: ten arrows are one write, once they rest", async () => {
  const { sent } = await open(TITLE);
  jest.useFakeTimers();
  for (let i = 0; i < 10; i++) fireEvent.keyDown(field("font-size"), { key: "ArrowUp" });
  expect(field("font-size").value).toBe("54");
  expect(sent()).toEqual([]);
  act(() => jest.runAllTimers());
  jest.useRealTimers();
  await waitFor(() =>
    expect(sent()).toEqual([[{ kind: "style", at: 2, values: { "font-size": "54px" } }]]),
  );
});

it("BRD-57: an image without a description says it is missing, and takes one", async () => {
  const { sent } = await open([{ at: 4, kind: "image", words: "" }]);
  await screen.findByText(e("noDescription"), asWritten);
  const field = screen.getByLabelText(e("describe"));
  fireEvent.change(field, { target: { value: "Un toit sous la pluie" } });
  fireEvent.blur(field);
  await waitFor(() =>
    expect(sent()).toEqual([[{ kind: "image", at: 4, alt: "Un toit sous la pluie" }]]),
  );
});

it("BRD-56: a locked element shows its values and takes none", async () => {
  const { sent } = await open(TITLE, HTML.replace('at="1"', 'at="1" data-cb-locked=""'));
  await screen.findByText(e("locked"));
  expect(field("font-size").disabled).toBe(true);
  for (const act of ["remove", "duplicate"] as const) {
    const button = screen.getByRole("button", { name: e(act) });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(button);
  }
  expect(sent()).toEqual([]);
});

it("DSG-12: a component picked shows its own settings, a part laid whole and a locked one none", async () => {
  const laid = (inside: string) => `<body data-cb-at="0">${inside}</body>`;
  const nodes = [{ at: 1, kind: "part" as const, words: "" }];
  await open(nodes, laid('<cb-bouton data-cb-at="1">Payer</cb-bouton>'));
  expect(await screen.findByText(`bouton ${SCREEN.path} 1`)).toBeTruthy();
  expect(screen.queryByText(e("part"))).toBeNull();
  cleanup();
  await open(nodes, laid('<boardy-part data-cb-at="1" src="parts/nav.html"></boardy-part>'));
  expect(await screen.findByText(e("part"))).toBeTruthy();
  cleanup();
  await open(nodes, laid('<cb-bouton data-cb-at="1" data-cb-locked>Payer</cb-bouton>'));
  expect(await screen.findByText(e("locked"))).toBeTruthy();
  expect(screen.queryByText(`bouton ${SCREEN.path} 1`)).toBeNull();
});

it("BRD-58, BRD-61: an element removed comes back from the sentence that says it", async () => {
  const undo = { sha256: "b".repeat(64), start: 0, end: 0, text: "x", seal: "s" };
  const taken: unknown[] = [];
  const { sent } = await open(TITLE, HTML, {
    "POST /api/v1/boards/{id}/screens/{path}/edits": () => written(undo),
    "POST /api/v1/boards/{id}/screens/{path}/edits/undo": (call) => {
      taken.push(call.body);
      return written({ ...undo, sha256: SHA });
    },
  });
  fireEvent.click(screen.getByRole("button", { name: e("remove") }));
  await waitFor(() => expect(sent()).toEqual([[{ kind: "remove", at: 2 }]]));
  fireEvent.click(await screen.findByText(t("boards.board.layers.undo")));
  await waitFor(() => expect(taken).toEqual([undo]));
  // The sentence has a heading of its own.
  await screen.findByLabelText(e("words"));
});

it("BRD-57: a size dragged by its name is seen on the screen at each step and written once", async () => {
  const { sent, tried } = await open(TITLE);
  await waitFor(() => expect(field("font-size").value).toBe("44"));
  const name = screen.getByText(e("properties.font-size"), { selector: "span" });
  name.setPointerCapture = () => {};
  fireEvent.pointerDown(name, { button: 0, clientX: 0 });
  fireEvent.pointerMove(name, { clientX: 2 });
  fireEvent.pointerMove(name, { clientX: 2 });
  fireEvent.pointerMove(name, { clientX: 4 });
  expect(tried).toEqual([{ "font-size": "45px" }, { "font-size": "46px" }]);
  expect(sent()).toEqual([]);
  fireEvent.pointerUp(name);
  await waitFor(() =>
    expect(sent()).toEqual([[{ kind: "style", at: 2, values: { "font-size": "46px" } }]]),
  );
  // Refused: the page takes it off.
  await waitFor(() => expect(tried.at(-1)).toBeNull());
});

it("DSG-23: a value said by a token leads to it, for who may change the project's", async () => {
  const user = userEvent.setup();
  const named = e("tokens", { name: e("properties.color") });
  const edit = { name: e("editToken", { name: "encre" }) };
  const { asked, sent } = await open(TITLE, HTML, tokens(true));
  await user.click(await screen.findByRole("button", { name: named }));
  await user.click(await screen.findByRole("menuitem", edit));
  expect(asked).toEqual(["--encre"]);
  expect(sent()).toEqual([]);
  cleanup();
  await open(TITLE);
  await user.click(await screen.findByRole("button", { name: named }));
  await screen.findByRole("menuitem", { name: /encre/ });
  expect(screen.queryByRole("menuitem", edit)).toBeNull();
});
