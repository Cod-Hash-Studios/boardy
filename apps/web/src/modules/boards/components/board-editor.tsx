"use client";

import { useBoard } from "@app/data/modules/boards/hooks";
import { useLiveRoom } from "@app/data/modules/live/hooks";
import { useMe, useOrganizationId } from "@app/data/modules/users/hooks";
import type { BoardDTO } from "@app/types/modules/boards/dto";
import type { ProjectDTO } from "@app/types/modules/projects/dto";
import type { VersionDTO } from "@app/types/modules/versions/dto";
import {
  CodeXml,
  Columns2,
  Download,
  Expand,
  GalleryVerticalEnd,
  History as HistoryIcon,
  Keyboard,
  Layers,
  LibraryBig,
  Menu,
  MessageSquarePlus,
  MessagesSquare,
  Play,
  Search,
  Settings2,
  TextCursorInput,
  UserPlus,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import {
  type PointerEvent,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { QueryState } from "@/components/query-state";
import { Button } from "@/components/ui/button";
import { useHasRoomBeside, useScreen } from "@/hooks/use-is-phone";
import { useOncePer } from "@/hooks/use-once-per";
import { getPathname, useRouter } from "@/i18n/navigation";
import { hashColor } from "@/lib/format";
import { loadable, loadWhenIdle } from "@/lib/loadable";
import { bridgeOf, makerOf, useAgentsFound, useLocalRun } from "@/lib/local-agents";
import { cn } from "@/lib/utils";
import { useBoardPreferences } from "@/stores/board-preferences";
import { useBoardView } from "@/stores/board-view";
import { wireFacet } from "../api-page-store";
import type { BoardControls, CanvasTool } from "../canvas/board-controls";
import type { ElementStyle } from "../canvas/element-grips";
import { historyOf, type Said } from "../engine/history";
import { ACT_SHORTCUTS, isMac, PLAY_KEYS, written } from "../engine/keys";
import { AgentLight } from "./agent-light";
import { AgentDisc, AskBar, PlugPlate } from "./ask-bar";
import { lightOf } from "./ask-doing";
import { GIVEN_MOST, type Given, wordsOfRemark } from "./ask-given";
import type { BoardAct } from "./board-acts";
import { type BarAct, BarButton, SideButton } from "./board-bar";
import { fitLanded } from "./board-events";
import type { ExportSelection } from "./board-exports";
import { BoardFollow, type Followed } from "./board-follow";
import { boardGone } from "./board-gone";
import { useBoardLeave } from "./board-leave";
import { BoardLoading } from "./board-loading";
import type { BoardParts } from "./board-parts";
import { BoardPhone } from "./board-phone";
import { BoardPresence } from "./board-presence";
import { Surface } from "./board-surface";
import { BoardTools, DRAWING_TOOLS, useBoardTools } from "./board-tools";
import { Zoom } from "./board-zoom";
import { stepsOf } from "./element-steps";
import type { LeftTab } from "./left-panel";
import { aboutBoard } from "./library-about";
import { PageCanvas } from "./page-canvas";
import { PageElements } from "./page-elements";
import { PageTabs, useNewPage } from "./page-tabs";
import { BesideBoard } from "./play-beside";
import type { PlayWay } from "./play-choices";
import { PlayPanel } from "./play-panel";
import { ScreenActions, type ScreenActs } from "./screen-actions";
import { useAsk } from "./use-ask";
import { useBoardKeys } from "./use-board-keys";
import { useBoardLook } from "./use-board-look";
import { useDesignSteps } from "./use-design-steps";
import { useElementEdits } from "./use-element-edits";
import { useElementPick } from "./use-element-pick";
import { useSentThings } from "./use-sent-things";
import { useUndoToast } from "./use-undo-toast";

/** The exports' menu and their jobs, loaded after the board: its button shows once they are. */
const BoardMore = loadable(() => import("./board-exports").then((m) => m.BoardMore));

/** The board's menu, its settings and its shortcuts, each loaded as it is first opened (BRD-35). */
const BoardMenu = loadable(() => import("./board-menu").then((m) => m.BoardMenu));

const BoardSettings = loadable(() => import("./board-settings").then((m) => m.BoardSettings));

const BoardShortcuts = loadable(() => import("./board-shortcuts").then((m) => m.BoardShortcuts));

/** The palette (BRD-63), loaded once the canvas is: the first word typed in it is never the board's. */
const BoardPalette = loadable(() => import("./board-palette").then((m) => m.BoardPalette));

/** “Undo” and “Redo”, with the kit's tooltip, loaded after the board (BRD-27). */
const BoardHistory = loadable(() => import("./board-history").then((m) => m.BoardHistory));

/** What the board is made of (BRD-55), loaded as it is first opened. */
const LeftPanel = loadable(() => import("./left-panel").then((m) => m.LeftPanel));

/** The library beside the board (LIB-15), loaded as it is first opened. */
const LibraryPanel = loadable(() => import("./library-panel").then((m) => m.LibraryPanel));

const LibrarySheet = loadable(() => import("./library-sheet").then((m) => m.LibrarySheet));

/** The board's versions (HIS-01 to HIS-07): their list, and one looked at, loaded as first asked. */
const VersionsPanel = loadable(() => import("./board-versions").then((m) => m.VersionsPanel));

const VersionView = loadable(() => import("./board-versions").then((m) => m.VersionView));

/**
 * A screen's rename and its form, loaded as a screen is first selected alone: offline, absent until
 * the network is back, never taking the board down (`./loadable.tsx`).
 */
const RenameScreen = loadable(() => import("./rename-screen").then((m) => m.RenameScreen));

/**
 * The look of what is selected, or of what the tool in hand draws, loaded as a zone, a section or an
 * object is first selected or a drawing tool first taken: its pickers stay out of the first load.
 */
const ElementPanel = loadable(() => import("./element-panel").then((m) => m.ElementPanel));

const PropertiesPanel = loadable(() => import("./properties-panel").then((m) => m.PropertiesPanel));

const BoardContextMenu = loadable(() =>
  import("./board-context-menu").then((m) => m.BoardContextMenu),
);

/** What is pressed first on a board, by who looks and by who arranges it: loaded once it is drawn. */
const SOON = [BoardMenu, LeftPanel];
const SOON_EDITING = [...SOON, LibraryPanel, PropertiesPanel, ElementPanel, RenameScreen];

interface EditorProps extends BoardParts {
  boardId: string;
  /** `?page=`: the page open, else the first. */
  pageId: string | undefined;
  /** `?screen=`: a screen the board opens framed on, as the prototype's Quitter and Commenter ask. */
  screenId?: string | undefined;
  /** `?share=`: the sheet opens on arrival, this address filled in (SHR-14). */
  invite?: string | undefined;
  /** The project's name for the bar, when the reader may see the project. */
  project: Pick<ProjectDTO, "id" | "name"> | null;
  /** The organization a member works in and whether they have another; `null` for a guest. */
  organization?: { name: string } | null;
}

/** A board (`BOARD · Editor · Main`): its bar, its page tabs, its tools and its canvas, the whole window. */
export function BoardEditor({ boardId, pageId, ...props }: EditorProps) {
  const t = useTranslations("boards.board");
  const tCommon = useTranslations("common");
  const board = useBoard(boardId, pageId);
  return (
    // A board waits as its canvas does: the mark over its track, in the window's middle.
    <QueryState
      query={board}
      skeleton={<BoardLoading label={tCommon("loading")} />}
      error={t("loadError")}
      gone={boardGone}
    >
      {(loaded) => <Editor board={loaded} asked={pageId} {...props} />}
    </QueryState>
  );
}

function Editor({
  board,
  project,
  share,
  logo,
  organization = null,
  screenId,
  layer,
  proposals,
  design,
  agentMarks,
  plug,
  remarks,
  soon,
  asked,
  invite,
}: Omit<EditorProps, "boardId" | "pageId"> & {
  board: BoardDTO;
  /** The page the board was asked with, as its address names it: its read is the page's. */
  asked: string | undefined;
}) {
  const t = useTranslations("boards.board");
  const tBoards = useTranslations("boards");
  const screen = useScreen();
  // BRD-08: who else has the board open, their cursors and drags; held on the computer alone.
  const room = useLiveRoom(screen === "computer" ? board.id : null);
  // BRD-09: a viewer or a commenter looks; on a phone, nobody arranges.
  const readOnly = board.myAccess !== "edit";
  const [tool, setTool] = useState<CanvasTool>("select");
  // BRD-44: the person whose view this tab shows, until a gesture of one's own takes it back.
  const [following, setFollowing] = useState<Followed | null>(null);
  const unfollow = () => setFollowing(null);
  // A layer over the board picks a point of a screen (a thread's pin): the hand meanwhile.
  const [picking, setPicking] = useState(false);
  // One panel at a time on the right: the threads, the proposals (PRP-16), or the history (HIS-01).
  const [right, setRight] = useState<"comments" | "proposals" | "versions" | null>(null);
  const press = (which: NonNullable<typeof right>) => setRight(right === which ? null : which);
  const [count, setCount] = useState(0);
  // How many proposals wait for a decision on this page.
  const [open, setOpen] = useState(0);
  // HIS-02: the version looked at in place of the board of now.
  const [viewing, setViewing] = useState<VersionDTO | null>(null);
  // SHR-14: opened from a request's notification, the sheet opens at once, its address filled in.
  const [sharing, setSharing] = useState(Boolean(invite && share));
  const [shareOpened, setShareOpened] = useState(Boolean(invite && share));
  const { onKept, leavePage, leaveTyped, leave, question } = useBoardLeave();
  // BRD-35: the board's menu and what it opens, each loaded as it is first asked, then kept so it
  // closes with its own motion.
  const [menu, setMenu] = useState({ open: false, opened: false });
  const [dialog, setDialogState] = useState<"settings" | "shortcuts" | null>(null);
  const [settingsOpened, setSettingsOpened] = useState(false);
  const [shortcutsOpened, setShortcutsOpened] = useState(false);
  const setDialog = (next: "settings" | "shortcuts" | null) => {
    if (next === "settings") setSettingsOpened(true);
    if (next === "shortcuts") setShortcutsOpened(true);
    setDialogState(next);
  };
  // BRD-75: the person's agent, asked on the board; none for who only looks.
  const found = useAgentsFound();
  const organizationId = useOrganizationId();
  const run = useLocalRun(board.id);
  const [asking, setAsking] = useState(false);
  const mayAsk = !readOnly && organizationId !== null && agentMarks !== undefined;
  const agents = mayAsk ? (found ?? []).filter(({ state }) => state === "ready") : [];
  // BRD-78: theirs is hosted and not plugged in yet, which is done where it would draw.
  const isOut = mayAsk && plug !== undefined && found !== null && agents.length === 0;
  const mayPlug = isOut && bridgeOf()?.hosted !== undefined;
  const drawer = agents.find(({ id }) => id === run?.agent) ?? agents[0];
  const [given, setGiven] = useState<readonly Given[]>([]);
  const isAsking = asking && (drawer !== undefined || mayPlug);
  const ask = useAsk({ boardId: board.id, organizationId, agents, run });
  const [exporting, setExporting] = useState(false);
  const [palette, setPalette] = useState<{ open: boolean; opener: Element | null }>({
    open: false,
    opener: null,
  });
  const router = useRouter();
  const back = project
    ? ({ pathname: "/projects/[projectId]", params: { projectId: project.id } } as const)
    : "/dashboard";
  // PRO-01: the screen selected plays first, else the page's first.
  const selected = useBoardView((state) => state.selection);
  const screens = new Set(board.page.screens.map((s) => s.id));
  const sections = new Set(board.page.nodes.filter((n) => n.kind === "section").map((n) => n.id));
  const chosen: ExportSelection = {
    screens: board.page.screens.filter((s) => selected.includes(s.id)).map((s) => s.id),
    section:
      selected.length === 1 && sections.has(selected[0] ?? "") ? (selected[0] ?? null) : null,
  };
  const first = selected.find((id) => screens.has(id));
  // BRD-55: the layers show the screen selected, and stay on it once an element of it is.
  const layersKept = useBoardPreferences((state) => state.layers);
  const keepLayers = useBoardPreferences((state) => state.setLayers);
  // LIB-15: one panel at a time on the left. The layers left open come back once the library closes.
  const [library, setLibrary] = useState({ open: false, opened: false });
  const openLibrary = (open: boolean) => setLibrary({ open, opened: true });
  const layers = layersKept && !library.open;
  const setLayers = (open: boolean) => {
    keepLayers(open);
    if (open) openLibrary(false);
  };
  // Once opened, its panel stays, seen or not: a token's value typed and not saved yet is in it.
  const [layersOpened, setLayersOpened] = useState(layers);
  if (layers && !layersOpened) setLayersOpened(true);
  const [engine, setEngine] = useState<BoardControls | null>(null);
  const drawn = engine !== null;
  useEffect(() => {
    if (!drawn) return;
    return loadWhenIdle([...(readOnly ? SOON : SOON_EDITING), ...(soon ?? [])]);
  }, [drawn, readOnly, soon]);
  const [elements] = useState(() => new PageElements());
  const pressedIn = useSyncExternalStore(
    elements.subscribe,
    () => elements.selectedIn,
    () => null,
  );
  const [layered, setLayered] = useState<string | null>(null);
  const looked = first ?? (pressedIn && screens.has(pressedIn) ? pressedIn : layered);
  if (looked !== layered) setLayered(looked);
  const shown = board.page.screens.find((s) => s.id === looked) ?? null;
  // BRD-21 to BRD-28: the page's undo stack, kept across the page's remounts, and its sentence.
  const history = historyOf(board.id, board.page.id, wireFacet);
  // BRD-61: the changes made by hand in its screens and to its design, undone among the gestures.
  const steps = stepsOf(history);
  const { pick, choose, hold, landing } = useElementPick(board.id, {
    engine,
    elements,
    steps,
    screen: shown,
    isLayered: layers,
  });
  // BRD-57: the elements picked have their panel where the board's own is, one at a time.
  const picked =
    !readOnly && !picking && right === null && layers && pick?.screenId === shown?.id ? pick : null;
  // DSG-23: the left panel and the right one speak of the same thing. A component's sheet stands
  // where an element's panel does, until one is picked.
  const [tab, setTab] = useState<LeftTab>("layers");
  const [token, setToken] = useState<string | null>(null);
  const [component, setComponent] = useState<string | null>(null);
  if (pick && component) setComponent(null);
  const openComponent = (name: string) => {
    choose(null);
    setComponent(name);
    setTab("components");
  };
  // A button of the bars pressed with the pointer leaves the keyboard to the board: the next key is
  // its. One that opens a menu keeps it, and so does what is drawn over the bars.
  const leaveKeys = ({ currentTarget, target }: PointerEvent<HTMLElement>) => {
    const pressed = target instanceof Element ? target.closest("button") : null;
    if (pressed && !pressed.ariaHasPopup && currentTarget.contains(pressed)) engine?.focus();
  };
  // BRD-05: a screen renamed by a double press on its name, by who arranges.
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const renaming = readOnly ? undefined : board.page.screens.find((s) => s.id === renamingId);
  const search = useSearchParams();
  const isAskedBeside = search.get("beside") === "1";
  const version = search.get("version");
  const playAt = (id: string | undefined) =>
    ({
      pathname: "/boards/[boardId]/play",
      params: { boardId: board.id },
      query: {
        page: board.page.id,
        ...(id ? { screen: id } : {}),
        ...(isAskedBeside && version ? { version } : {}),
      },
    }) as const;
  const playWhole = (id = first) => leave(() => router.push(playAt(id)));
  // PRO-27: the prototype beside the board, where the window has room for both.
  const locale = useLocale();
  const colour = hashColor(useMe().data?.id ?? "");
  const isWide = useHasRoomBeside();
  const hasRoom = isWide === true && screen === "computer";
  const isBeside = isAskedBeside && hasRoom;
  /** Written in the address alone: the board stays as it is, with no word to the server. */
  const setBeside = (on: boolean, id = first) =>
    window.history[on ? "pushState" : "replaceState"](
      null,
      "",
      getPathname({
        href: {
          pathname: "/boards/[boardId]",
          params: { boardId: board.id },
          query: {
            page: board.page.id,
            ...(id ? { screen: id } : {}),
            ...(on ? { beside: "1" } : {}),
          },
        },
        locale,
      }),
    );
  // Its address opened where there is no room for both: the player alone.
  useOncePer(isWide !== null && screen !== null ? board.id : null, (known) => {
    if (known && isAskedBeside && !hasRoom) router.replace(playAt(screenId));
  });
  const ways: PlayWay[] = [
    { id: "whole", label: tBoards("play.run"), icon: <Expand aria-hidden />, run: playWhole },
  ];
  if (hasRoom)
    ways.unshift({
      id: "beside",
      label: tBoards("play.beside.open"),
      icon: <Columns2 aria-hidden />,
      run: (id) => setBeside(true, id),
    });
  const playAtOnce = (id = first) => (hasRoom ? setBeside(true, id) : playWhole(id));
  const screenActs: ScreenActs = {
    play: playAtOnce,
    comment: layer && board.myAccess !== "view" ? () => setPicking(true) : undefined,
    rename: setRenamingId,
  };
  const picker = useRef<HTMLInputElement>(null);
  const edits = useElementEdits(board.id, { steps, landing });
  const { keep, takeBack } = useDesignSteps(board.id, {
    steps,
    landing,
    picked: pick && shown?.id === pick.screenId ? { ...pick, path: shown.path } : null,
  });
  /** BRD-67: set by an element's handles on the board, and written as its panel writes it. */
  const styleElement = async (screenId: string, { sha256, at, values }: ElementStyle) => {
    const path = board.page.screens.find(({ id }) => id === screenId)?.path;
    if (!path) return;
    const nodes = pick?.screenId === screenId ? pick.nodes : [];
    const isPicked = nodes.length === 1 && nodes[0]?.at === at;
    const on = { screenId, sha256, nodes: isPicked ? nodes : [] };
    const written = await edits.send(on, path, [{ kind: "style", at, values }]);
    if (written === null) engine?.previewElement(screenId, sha256, [at], null);
  };
  const goBack = (chord: "undo" | "redo") => {
    if (!engine) return;
    const [design, element] = [takeBack(), edits.takeBack()];
    void steps[chord](engine, (step) => {
      if ("asked" in step) return design(step);
      return "are" in step ? sent.takeBack(step) : element(step);
    });
  };
  useBoardKeys({
    onStep: readOnly || !engine ? null : goBack,
    onPalette:
      engine && !viewing
        ? () =>
            setPalette(
              palette.open
                ? { ...palette, open: false }
                : { open: true, opener: document.activeElement },
            )
        : null,
    onLibrary: readOnly || viewing ? null : () => openLibrary(!library.open),
    isPaletteOpen: palette.open,
    onPlay: viewing ? null : () => playAtOnce(),
  });
  // The engine of the page shown follows them: another page's, once they changed page, takes over.
  const taken = useEffectEvent(unfollow);
  useEffect(() => {
    engine?.follow(following?.userId ?? null, taken);
    return () => engine?.follow(null);
  }, [engine, following]);
  // Zones, sections and objects alone selected, several things of any kind, or a drawing tool in
  // hand, by who arranges: what the properties panel sets the look of, or lines up.
  const styled =
    !readOnly &&
    engine !== null &&
    (selected.length > 1 ||
      (selected.length > 0 && selected.every((id) => engine.page.read().nodes.has(id))) ||
      DRAWING_TOOLS.has(tool));
  const sayUndo = useUndoToast();
  const said = useEffectEvent((one: Said) => sayUndo(one));
  useEffect(() => {
    history.onSaid = said;
    return () => {
      history.onSaid = null;
    };
  }, [history]);
  useBoardLook(engine);
  const openPage = (pageId: string, screen?: string) =>
    leavePage(() =>
      router.replace(
        {
          pathname: "/boards/[boardId]",
          params: { boardId: board.id },
          query: { page: pageId, ...(screen ? { screen } : {}) },
        },
        { scroll: false },
      ),
    );
  const newPage = useNewPage(board, openPage);
  const sent = useSentThings(board, { steps, engine, openPage });
  const sends = {
    pages: board.pages.filter(({ id }) => id !== board.page.id),
    toPage: sent.toPage,
  };
  // The comment stands among the tools: another taken puts it down.
  const takeTool = (next: CanvasTool) => {
    setPicking(false);
    setTool(next);
  };
  const { tools, placed } = useBoardTools({ engine, onTool: takeTool, picker });
  const settingsAct: BoardAct | null = readOnly
    ? null
    : {
        id: "settings",
        label: tBoards("menu.settings"),
        icon: Settings2,
        run: () => setDialog("settings"),
      };
  // Until the browser says which screen it is, nothing that would load the engine on a phone.
  if (screen === null) return <div className="h-dvh bg-backdrop" />;
  const settings =
    dialog === "settings" || settingsOpened ? (
      <BoardSettings
        open={dialog === "settings"}
        onOpenChange={(open) => setDialog(open ? "settings" : null)}
        board={board}
        onDeleted={() => router.push(back)}
      />
    ) : null;
  // BRD-09: a phone's board is a list to read; its menu holds what needs no canvas.
  if (screen === "phone")
    return (
      <>
        <BoardPhone
          board={board}
          project={project}
          menuOpen={menu.open}
          onMenu={() => setMenu({ open: true, opened: true })}
          onLibrary={() => openLibrary(true)}
        />
        {library.opened ? (
          <LibrarySheet board={board} open={library.open} onOpenChange={openLibrary} />
        ) : null}
        {menu.opened ? (
          <BoardMenu
            phone
            open={menu.open}
            onOpenChange={(open) => setMenu({ open, opened: true })}
            board={board}
            project={project}
            organization={organization}
            logo={logo}
            leave={leave}
            acts={settingsAct ? [settingsAct] : []}
          />
        ) : null}
        {settings}
      </>
    );
  if (viewing)
    return (
      <div className="relative h-dvh overflow-hidden bg-backdrop">
        <VersionView board={board} version={viewing} onBack={() => setViewing(null)} />
        {right === "versions" ? (
          <VersionsPanel
            board={board}
            viewing={viewing.id}
            onView={setViewing}
            onClose={() => setRight(null)}
          />
        ) : null}
      </div>
    );
  const sheet =
    component && layers && !styled && !picking && right === null
      ? design?.component({
          name: component,
          canEdit: !readOnly,
          keep,
          onScreen: ({ id, pageId }) =>
            pageId === board.page.id ? engine?.show(new Set([id])) : openPage(pageId, id),
          leave,
          onClose: () => {
            setComponent(null);
            engine?.focus();
          },
        })
      : null;
  // What the bars offer, each once: its button and the palette read it here.
  const bar = {
    play: {
      id: "play",
      label: t("play"),
      icon: Play,
      keys: written(PLAY_KEYS, isMac()),
      run: () => playAtOnce(),
    },
    code: design && {
      id: "code",
      label: t("code"),
      icon: CodeXml,
      run: () =>
        leave(() =>
          design.code({
            page: board.page.id,
            ...(shown ? { screen: shown.id } : {}),
            ...(shown && picked?.nodes.length === 1 ? { at: picked.nodes[0]?.at } : {}),
          }),
        ),
    },
    comment:
      layer && board.myAccess !== "view"
        ? {
            id: "comment",
            label: t(picking ? "comments.stop" : "comments.add"),
            icon: MessageSquarePlus,
            keys: "C",
            isOn: picking,
            run: () => setPicking(!picking),
          }
        : null,
    comments: layer && {
      id: "comments",
      label: t("comments.count", { count }),
      icon: MessagesSquare,
      count,
      isOpen: right === "comments",
      run: () => press("comments"),
    },
    proposals: proposals && {
      id: "proposals",
      label: t("proposals.count", { count: open }),
      icon: GalleryVerticalEnd,
      count: open,
      isOpen: right === "proposals",
      run: () => press("proposals"),
    },
    layers: {
      id: "layers",
      label: t("layers.open"),
      icon: Layers,
      isOpen: layers,
      run: () => setLayers(!layers),
    },
    library: readOnly
      ? null
      : {
          id: "library",
          label: t("library.title"),
          icon: LibraryBig,
          keys: written(ACT_SHORTCUTS.library, isMac()),
          isOpen: library.open,
          run: () => openLibrary(!library.open),
        },
    ask:
      drawer || mayPlug
        ? {
            id: "ask",
            label: drawer
              ? t("ask.open", { agent: t(`ask.names.${drawer.id}`) })
              : t("ask.plug.open"),
            icon: TextCursorInput,
            isOpen: isAsking,
            run: () => setAsking(!isAsking),
          }
        : null,
    versions: {
      id: "versions",
      label: t("versions.open"),
      icon: HistoryIcon,
      isOpen: right === "versions",
      run: () => press("versions"),
    },
    share: share && {
      id: "share",
      label: t("share"),
      icon: UserPlus,
      run: () => {
        setShareOpened(true);
        setSharing(true);
      },
    },
  } satisfies Record<string, BarAct | null | undefined>;
  const paletteAct: BoardAct = {
    id: "palette",
    label: tBoards("palette.title"),
    icon: Search,
    keys: written(ACT_SHORTCUTS.palette, isMac()),
    run: () => setPalette({ open: true, opener: null }),
  };
  const shortcutsAct: BoardAct = {
    id: "shortcuts",
    label: tBoards("menu.shortcuts"),
    icon: Keyboard,
    run: () => setDialog("shortcuts"),
  };
  const menuActs = [settingsAct, paletteAct, shortcutsAct].filter((act) => act !== null);
  return (
    <BesideBoard
      open={isBeside}
      ground={board.background}
      board={board}
      engine={engine}
      colour={colour}
      comments={board.myAccess === "view" ? undefined : remarks}
      onWhole={playWhole}
      onClose={(id) => {
        setBeside(false, id);
        engine?.focus();
      }}
    >
      <PageCanvas
        key={board.page.id}
        page={board.page}
        tool={readOnly || picking ? "hand" : tool}
        readOnly={readOnly}
        boardName={board.name}
        background={board.background}
        boardId={board.id}
        filesSeal={board.filesSeal}
        asked={asked}
        captures={!readOnly && board.pages[0]?.id === board.page.id}
        kit={
          !readOnly && board.pages.length === 1
            ? design?.kit({ pageId: board.page.id, onStarted: fitLanded })
            : undefined
        }
        focus={screenId}
        onKept={onKept}
        onSent={sent.land}
        room={room}
        history={history}
        edits={edits}
        engine={engine}
        onEngine={setEngine}
        onElement={elements.tell}
        onElementStyle={(id, style) => void styleElement(id, style)}
        onTool={setTool}
        onRenameScreen={setRenamingId}
      />
      {engine && run && drawer ? (
        <AgentLight
          engine={engine}
          screenId={board.page.screens.find(({ path }) => path === lightOf(run))?.id ?? null}
          maker={makerOf(run.agent)}
        />
      ) : null}
      {proposals && engine ? (
        <Surface
          engine={engine}
          boardId={board.id}
          projectId={board.projectId}
          access={board.myAccess}
          panel={right === "proposals"}
          setPanel={(on) => setRight(on ? "proposals" : null)}
          setCount={setOpen}
          picking={false}
          setPicking={setPicking}
          openPage={openPage}
        >
          {proposals}
        </Surface>
      ) : null}
      <div
        onPointerUp={leaveKeys}
        className="pointer-events-none absolute inset-x-3 top-3 flex flex-wrap items-center gap-2 *:pointer-events-auto md:flex-nowrap"
      >
        <SideButton
          act={{
            id: "menu",
            label: t("menu"),
            icon: Menu,
            isOpen: menu.open,
            run: () => setMenu({ open: true, opened: true }),
          }}
        />
        <SideButton act={bar.layers} />
        {bar.library ? <SideButton act={bar.library} /> : null}
        <PageTabs board={board} project={project} newPage={newPage} open={openPage} />
        <div className="ms-auto flex min-h-11 shrink-0 flex-wrap items-center rounded-surface lg:gap-2 board-surface px-2">
          {room ? (
            <BoardPresence
              room={room}
              titleOf={(id) => board.page.screens.find((one) => one.id === id)?.title}
              following={following?.userId ?? null}
              onFollow={setFollowing}
            />
          ) : null}
          {isBeside ? null : (
            <PlayPanel
              boardId={board.id}
              pageId={board.page.id}
              selected={first ?? null}
              room={room}
              ways={ways}
            />
          )}
          {/* Beside its prototype, the board's bar keeps what it is worked on with. */}
          {/* Proposals wait for somebody: they are said here only while there are some. */}
          {[bar.comments, open > 0 || right === "proposals" ? bar.proposals : null].map((act) =>
            act ? <BarButton key={act.id} act={act} /> : null,
          )}
          {renaming ? <RenameScreen screen={renaming} onClose={() => setRenamingId(null)} /> : null}
          {readOnly ? null : (
            <BoardHistory
              steps={steps}
              onUndo={() => goBack("undo")}
              onRedo={() => goBack("redo")}
            />
          )}
          {isBeside && !exporting ? null : (
            <BoardMore
              acts={[bar.versions, bar.proposals, bar.code].flatMap((act) => (act ? [act] : []))}
              boardId={board.id}
              pageId={board.page.id}
              selection={chosen}
              open={exporting}
              onOpenChange={setExporting}
            />
          )}
          {bar.share ? (
            <Button size="sm" onClick={bar.share.run}>
              <bar.share.icon aria-hidden className="lg:hidden" />
              <span className="max-lg:sr-only">{bar.share.label}</span>
            </Button>
          ) : null}
          {isBeside ? null : <Zoom pageId={board.page.id} />}
        </div>
      </div>
      {layersOpened ? (
        <LeftPanel
          hidden={!layers}
          tab={tab}
          onTab={setTab}
          edits={edits}
          screen={layers ? shown : null}
          canEdit={!readOnly}
          pick={pick}
          onPick={choose}
          elements={elements}
          onHover={(sha256, at) => shown && engine?.hoverElement(shown.id, sha256, at)}
          lines={{
            page: board.page,
            selection: selected,
            onShow: (ids) => engine?.show(new Set(ids)),
            onLock: (id, locked) => engine?.lock([id], locked),
          }}
          onClose={() => setLayers(false)}
          components={
            layers &&
            design?.components({
              pageId: board.page.id,
              canEdit: !readOnly,
              onStarted: fitLanded,
              open: component,
              onOpen: openComponent,
            })
          }
          tokens={(open) =>
            design?.tokens({
              pageId: board.page.id,
              file: (shown ?? board.page.screens[0])?.path ?? null,
              canEdit: !readOnly,
              shown: layers && open,
              keep,
              open: token,
              onOpen: setToken,
              onStarted: fitLanded,
              leave,
            })
          }
        />
      ) : null}
      {library.opened && !readOnly && engine ? (
        <LibraryPanel
          boardId={board.id}
          name={board.name}
          page={board.page}
          engine={engine}
          open={library.open}
          onClose={() => openLibrary(false)}
          onAddOwn={() => picker.current?.click()}
          // While the field is open, what is put on the board goes with the sentence too.
          onTake={
            isAsking
              ? (one) =>
                  one.kind === "reference" &&
                  setGiven((now) =>
                    now.length >= GIVEN_MOST || now.some(({ id }) => id === one.card.id)
                      ? now
                      : [...now, { kind: "reference", id: one.card.id, card: one.card }],
                  )
              : undefined
          }
        />
      ) : null}
      {styled && engine && !picking && right !== "proposals" ? (
        <PropertiesPanel boardId={board.id} engine={engine} selection={selected} tool={tool} />
      ) : null}
      {picked && shown && !styled ? (
        <ElementPanel
          edits={edits}
          steps={steps}
          projectId={board.projectId}
          screen={shown}
          pick={picked}
          onPick={choose}
          onType={hold}
          onPreview={({ screenId, sha256, nodes }, values) =>
            engine?.previewElement(
              screenId,
              sha256,
              nodes.map((node) => node.at),
              values,
            )
          }
          settings={
            design &&
            ((use) => design.settings({ ...use, keep, onOpen: () => openComponent(use.name) }))
          }
          onToken={(name) => {
            setTab("tokens");
            setToken(name);
          }}
        />
      ) : null}
      {sheet}
      {!readOnly &&
      !picking &&
      right === null &&
      !picked &&
      !sheet &&
      first &&
      selected.length === 1 ? (
        <ScreenActions screenId={first} acts={screenActs} />
      ) : null}
      {!readOnly && engine ? (
        <BoardContextMenu engine={engine} acts={screenActs} sends={sends} />
      ) : null}
      {right === "versions" ? (
        <VersionsPanel
          board={board}
          viewing={null}
          onView={(version) => leaveTyped(() => setViewing(version))}
          onClose={() => setRight(null)}
        />
      ) : null}
      {room && following ? (
        <BoardFollow
          room={room}
          person={following}
          pageId={board.page.id}
          onPage={openPage}
          onEnd={unfollow}
        />
      ) : null}
      {layer && engine ? (
        <Surface
          engine={engine}
          boardId={board.id}
          projectId={board.projectId}
          access={board.myAccess}
          panel={right === "comments"}
          setPanel={(on) => setRight(on ? "comments" : null)}
          setCount={setCount}
          picking={picking}
          setPicking={setPicking}
          openPage={openPage}
          agent={
            drawer && agentMarks
              ? {
                  name: t(`ask.names.${drawer.id}`),
                  mark: <AgentDisc id={drawer.id} marks={agentMarks} />,
                  isBusy: ask.isRunning || ask.isSending,
                  ask: (thread) => {
                    // What it does, or why it did not, is said over the field.
                    setAsking(true);
                    const { path } =
                      board.page.screens.find(({ id }) => id === thread.screen.id) ?? {};
                    return ask.send({
                      words: wordsOfRemark(thread, path),
                      links: [],
                      ...(bridgeOf()?.remarks ? { thread: thread.id } : {}),
                    });
                  },
                }
              : null
          }
          onPlug={mayPlug ? () => setAsking(true) : undefined}
        >
          {layer}
        </Surface>
      ) : null}
      <div
        className={cn(
          "pointer-events-none absolute inset-x-3 top-20 bottom-3 z-20 flex flex-col-reverse items-center gap-2 *:pointer-events-auto",
          // The library keeps its place: the field stands in what is left beside it.
          isAsking && library.open && "lg:ps-103",
        )}
      >
        {readOnly ? (
          <div className="mx-auto flex items-center gap-2 rounded-surface board-surface px-3 py-2 type-caption text-muted-foreground">
            {t("readOnly")}
            {bar.comment ? <BarButton act={bar.comment} side="top" /> : null}
          </div>
        ) : (
          <BoardTools
            tools={tools}
            placed={placed}
            tool={tool}
            picker={picker}
            comment={bar.comment}
            ask={
              bar.ask && agentMarks
                ? {
                    ...bar.ask,
                    mark: <AgentDisc id={drawer?.id ?? "claude-code"} marks={agentMarks} />,
                  }
                : null
            }
            onPointerUp={leaveKeys}
          />
        )}
        {isAsking && !drawer ? (
          <PlugPlate onClose={() => setAsking(false)}>{plug}</PlugPlate>
        ) : null}
        {drawer && agentMarks ? (
          <AskBar
            boardId={board.id}
            about={aboutBoard(board.name, board.page)}
            given={given}
            onGiven={setGiven}
            onReference={() => openLibrary(true)}
            agents={agents}
            ask={ask}
            marks={agentMarks}
            run={run}
            titleOf={(path) => board.page.screens.find((one) => one.path === path)?.title}
            open={isAsking}
            onOpen={() => setAsking(true)}
            onClose={() => {
              setAsking(false);
              engine?.focus();
            }}
          />
        ) : null}
      </div>
      {share && shareOpened
        ? share({ open: sharing, onOpenChange: setSharing, board, invite })
        : null}
      {menu.opened ? (
        <BoardMenu
          open={menu.open}
          onOpenChange={(open) => setMenu({ open, opened: true })}
          board={board}
          project={project}
          organization={organization}
          logo={logo}
          leave={leave}
          acts={menuActs}
        />
      ) : null}
      {engine ? (
        <BoardPalette
          open={palette.open}
          opener={palette.opener}
          onOpenChange={(open) => setPalette({ ...palette, open })}
          board={board}
          engine={engine}
          selected={selected}
          screenActs={screenActs}
          sends={sends}
          acts={[
            ...(readOnly ? [] : [...tools, ...placed]),
            ...Object.values(bar).filter((act) => act != null),
            {
              id: "export",
              label: tBoards("exports.label"),
              icon: Download,
              run: () => setExporting(true),
            },
            ...(newPage ? [newPage] : []),
            ...menuActs.filter((act) => act !== paletteAct),
          ]}
          steps={steps}
          onStep={goBack}
          openPage={openPage}
          openBoard={(id) =>
            leave(() =>
              router.push({
                pathname: "/boards/[boardId]",
                params: { boardId: id },
              }),
            )
          }
        />
      ) : null}
      {settings}
      {dialog === "shortcuts" || shortcutsOpened ? (
        <BoardShortcuts
          open={dialog === "shortcuts"}
          onOpenChange={(open) => setDialog(open ? "shortcuts" : null)}
        />
      ) : null}
      {question}
    </BesideBoard>
  );
}
