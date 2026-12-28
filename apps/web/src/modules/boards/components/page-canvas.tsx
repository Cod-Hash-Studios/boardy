"use client";

import { usePage, usePageChanges, usePageReading } from "@app/data/modules/boards/hooks";
import type { LiveRoom } from "@app/data/modules/live/hooks";
import { useOrganizationId } from "@app/data/modules/users/hooks";
import type { PageDTO } from "@app/types/modules/boards/dto";
import type { EditScreenInput } from "@app/types/modules/screens/inputs";
import { Plug } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { useFormatter } from "@/hooks/use-formatter";
import { Link } from "@/i18n/navigation";
import { loadable } from "@/lib/loadable";
import { screenPackageSource } from "@/lib/screen-packages";
import { cn } from "@/lib/utils";
import { ApiPageStore, fromPage } from "../api-page-store";
import type { BoardControls, CanvasTool } from "../canvas/board-controls";
import type { ElementStyle } from "../canvas/element-grips";
import type { Refusal } from "../engine/changes";
import { type History, RecordingStore } from "../engine/history";
import { AgentAway } from "./agent-away";
import { FIT_EVENT, IMAGE_EVENT, LANDED_EVENT, PIN_EVENT, type ToPin } from "./board-events";
import type { PageElements } from "./page-elements";
import { useArrivedToast } from "./use-arrived-toast";
import { useBoardCapture } from "./use-board-capture";
import type { ElementEdits } from "./use-element-edits";
import { usePin } from "./use-pin";
import { usePlaceImage } from "./use-place-image";
import { useRemovalToast } from "./use-removal-toast";
import type { useSentThings } from "./use-sent-things";
import { useSetAsideToast } from "./use-set-aside-toast";

/** The board's canvas (decision 0037), on this page alone: its module loads as the board opens. */
const EditingCanvas = loadable(() =>
  import("../canvas/editing-canvas").then((m) => m.EditingCanvas),
);

/** Say why a refused gesture went back, near where it was let go, for a moment. */
const REFUSAL_MS = 3200;

/**
 * One page on the canvas, through `ApiPageStore`: its gestures applied at once and sent in a batch
 * once the editor pauses, its save said in the corner, a failed one kept on screen and sent again
 * (BRD-10).
 */
export function PageCanvas({
  page,
  tool,
  readOnly,
  boardName,
  background,
  boardId,
  asked,
  focus,
  onKept,
  onSent,
  room,
  history,
  engine,
  onEngine,
  onTool,
  onRenameScreen,
  onElement,
  onElementStyle,
  edits,
  captures,
  kit,
  filesSeal,
}: {
  /** BRD-50: an element of the screen in use changed by hand is written to its file at once. */
  edits: ElementEdits;
  /** The board's first page, shown to who edits it: its card's picture is captured here (PRJ-08). */
  captures: boolean;
  /** The way to start a new board from a kit, on the card its empty page shows (DSG-21). */
  kit?: ReactNode;
  /** The seal of the files its screens may name (`BoardDTO.filesSeal`). */
  filesSeal: string;
  onKept: (kept: boolean) => void;
  /** What was cut on another page is pasted on this one (BRD-72). */
  onSent: ReturnType<typeof useSentThings>["land"];
  history: History;
  engine: BoardControls | null;
  onEngine: (engine: BoardControls | null) => void;
  /** The board took another tool by itself: the toolbar shows that one. */
  onTool: (tool: CanvasTool) => void;
  /** A screen's name pressed twice: it is renamed (BRD-05). */
  onRenameScreen: (screenId: string) => void;
  /** The elements outlined in a screen's page changed (BRD-50). */
  onElement: PageElements["tell"];
  /** An element's space or corners set by its handles (BRD-67). */
  onElementStyle: (screenId: string, style: ElementStyle) => void;
  boardId: string;
  /** The page its board was asked with: the board's read is this page's, read again with it. */
  asked: string | undefined;
  focus: string | undefined;
  room: LiveRoom | null;
  page: PageDTO;
  tool: CanvasTool;
  readOnly: boolean;
  boardName: string;
  /** What the board's pages are drawn on (BRD-42). */
  background: string | null;
}) {
  const t = useTranslations("boards.board");
  // A member's board reads its pages kept on the machine, in the organization it is open in; read
  // once as the canvas mounts, as the engine takes it.
  const organizationId = useOrganizationId();
  const [packages] = useState(() =>
    organizationId
      ? { board: boardId, source: screenPackageSource(boardId, organizationId) }
      : undefined,
  );
  // BRD-29: each change leaves with what this tab has seen of what it writes, and each answer tells
  // the store, before the next batch leaves, what it wrote and what was set aside.
  const known = useRef<ApiPageStore | null>(null);
  // “Show”: the things set aside selected and fitted in view.
  const setAside = useSetAsideToast((ids) => engine?.show(ids));
  // E9: screens come out of view, “Show the new screens” fits the view on them.
  const arrived = useArrivedToast((ids) => {
    engine?.fit(ids);
    engine?.followAgents();
  });
  const [isAgentAway, setAgentAway] = useState(false);
  const changes = usePageChanges(boardId, page.id, {
    withBase: (change) => known.current?.withBase(change) ?? change,
    onAnswered: (batch, answer) => {
      const now = known.current;
      if (!now) return;
      // Read before the history reads the answer: an undo's other skips are its own sentence's;
      // and before the store does, which forgets the zones and sections its deletes named.
      setAside.answered(
        answer.skipped,
        now.read(),
        (id) => history.undoes(id),
        (id) => now.deletedOf(id),
      );
      now.answered(batch, answer);
    },
  });
  const keptNow = changes.status === "failed" || changes.status === "offline";
  const tell = useEffectEvent((now: boolean) => onKept(now));
  useEffect(() => tell(keptNow), [keptNow]);
  const [store] = useState(() => new ApiPageStore(page, changes.push));
  // This tab's writes, recorded on the page's history: the engine's commit and an image placed.
  const [recording] = useState(() => new RecordingStore(store, history));
  const [refusal, setRefusal] = useState<(Refusal & { x: number; y: number }) | null>(null);
  const snapshot = useSyncExternalStore(store.subscribe, store.read, store.read);
  const empty = snapshot.nodes.size === 0 && snapshot.screens.size === 0;

  useEffect(() => {
    known.current = store;
  }, [store]);
  const gesture = useEffectEvent(() => setAside.gesture());
  useEffect(() => {
    // My next gesture takes the set-aside sentence down: until then it stays.
    store.sender = (...wire) => {
      gesture();
      changes.push(...wire);
    };
  }, [store, changes.push]);

  // Left in place as the canvas leaves: what it drew last is still on its way.
  useEffect(() => {
    history.flush = changes.flush;
  }, [history, changes.flush]);

  // The page read again (a focus, a skipped change) is drawn once nothing waits to be sent.
  const fresh = usePage(boardId, asked);
  const settled = changes.status === "idle" || changes.status === "saved";
  useEffect(() => {
    if (settled) history.settle();
    if (settled && fresh.data) store.receive(fresh.data);
  }, [store, history, fresh.data, settled]);
  // Every read reaches the history, even one held back while a batch waits: an undo is judged on
  // the freshest page the tab knows, and waits for a read in flight.
  useEffect(() => {
    if (fresh.data && !settled) history.heard(fromPage(fresh.data));
  }, [history, fresh.data, settled]);
  const reading = usePageReading(boardId, asked);
  useEffect(() => {
    history.fetching(reading);
  }, [history, reading]);

  // A change the server passed over (a node archived meanwhile): the page is read again. Keyed on
  // the batch's answer, so two batches skipping as many changes each ask once.
  const reread = useEffectEvent(() => void fresh.refetch());
  useEffect(() => {
    if (changes.last) history.answered(changes.last.skipped);
    if (changes.last && changes.last.skipped.length > 0) reread();
  }, [changes.last, history]);

  // A batch the server refused for good drew a page it never held: once no gesture waits, the page
  // is read again and drawn as it is, and the person told, briefly.
  const [refusedShown, setRefusedShown] = useState(false);
  const [restoring, setRestoring] = useState(false);
  useEffect(() => {
    if (changes.refused > 0) setRestoring(true);
  }, [changes.refused]);
  const restore = useEffectEvent(async () => {
    setRestoring(false);
    const read = await fresh.refetch();
    if (read.data) store.replace(read.data);
    setRefusedShown(true);
  });
  useEffect(() => {
    if (restoring && settled) void restore();
  }, [restoring, settled]);
  useEffect(() => {
    if (!refusedShown) return;
    const timer = setTimeout(() => setRefusedShown(false), REFUSAL_MS);
    return () => clearTimeout(timer);
  }, [refusedShown]);

  useEffect(() => {
    engine?.connect(room);
  }, [engine, room]);

  useEffect(() => {
    if (!engine) return;
    const fit = () => engine.fit();
    window.addEventListener(FIT_EVENT, fit);
    return () => window.removeEventListener(FIT_EVENT, fit);
  }, [engine]);
  const [landing, setLanding] = useState<readonly string[]>([]);
  useEffect(() => {
    const land = (event: Event) => {
      if (event instanceof CustomEvent) setLanding(event.detail);
    };
    window.addEventListener(LANDED_EVENT, land);
    return () => window.removeEventListener(LANDED_EVENT, land);
  }, []);
  useEffect(() => {
    if (!engine || landing.length === 0) return;
    const landed = (fresh.data?.screens ?? []).filter(({ path }) => landing.includes(path));
    if (landed.length < landing.length) return;
    if (!landed.every(({ id }) => snapshot.screens.has(id))) return;
    engine.fit();
    setLanding([]);
  }, [engine, landing, fresh.data, snapshot]);

  const removal = useRemovalToast(engine);
  const image = usePlaceImage(boardId, recording);
  useBoardCapture(engine, recording, boardId, captures);
  const placeFiles = useEffectEvent((files: readonly File[], at: { x: number; y: number }) =>
    image.place(files, at),
  );
  // An image put back (an undo) that the bounds cannot count again: said as an upload past them is.
  const boundsReached = useEffectEvent(() => image.boundsReached());
  useEffect(() => {
    if (changes.last?.skipped.some((one) => one.reason === "bounds")) boundsReached();
  }, [changes.last]);
  useEffect(() => {
    if (!engine) return;
    const chosen = (event: Event) => {
      if (event instanceof CustomEvent) void placeFiles(event.detail, engine.centre());
    };
    window.addEventListener(IMAGE_EVENT, chosen);
    return () => window.removeEventListener(IMAGE_EVENT, chosen);
  }, [engine]);
  const pin = usePin(boardId, recording);
  const pinned = useEffectEvent((event: Event, on: BoardControls) => {
    if (!(event instanceof CustomEvent)) return;
    event.preventDefault();
    const { one, at, isQuiet, done } = event.detail as ToPin;
    const show = (ids: readonly string[]) => {
      if (!isQuiet) on.show(new Set(ids));
    };
    void pin({ one, at }, { centre: on.centre(), show }).then(done);
  });
  useEffect(() => {
    if (!engine) return;
    const asked = (event: Event) => pinned(event, engine);
    window.addEventListener(PIN_EVENT, asked);
    return () => window.removeEventListener(PIN_EVENT, asked);
  }, [engine]);
  useEffect(() => {
    if (!refusal) return;
    const timer = setTimeout(() => setRefusal(null), REFUSAL_MS);
    return () => clearTimeout(timer);
  }, [refusal]);

  const names = { zone: t("newZone"), section: t("newSection") };
  const label = t("canvasLabel", { name: `${boardName} · ${page.name}` });
  const useScreenLabels = {
    stop: t("useScreen.stop"),
    back: t("useScreen.back"),
    escape: t("useScreen.escape"),
    editable: !readOnly,
  };
  const videoLabels = {
    play: t("video.play"),
    pause: t("video.pause"),
    soundOn: t("video.soundOn"),
    soundOff: t("video.soundOff"),
    seek: t("video.seek"),
    volume: t("video.volume"),
    fullscreen: t("video.fullscreen"),
  };
  const writeEdits = async (screenId: string, input: EditScreenInput) => {
    const path = page.screens.find((one) => one.id === screenId)?.path;
    if (!path) return;
    engine?.screenEditing(screenId);
    const pick = { screenId, sha256: input.sha256, nodes: [] };
    engine?.screenEdited(screenId, await edits.send(pick, path, input.edits));
  };
  const refuse = (next: Refusal, at: { x: number; y: number }) => setRefusal({ ...next, ...at });
  return (
    <>
      <EditingCanvas
        boardId={boardId}
        store={recording}
        tool={tool}
        readOnly={readOnly}
        names={names}
        visitorName={t("presence.visitorName")}
        focus={focus}
        background={background}
        label={label}
        onEngine={onEngine}
        onTool={onTool}
        onRefusal={refuse}
        onFiles={(files, at) => void placeFiles(files, at)}
        onSent={onSent}
        onCut={() => toast.info(t("sent.cut"))}
        onImagesRemoved={removal.removed}
        onRemovalEnded={removal.ended}
        onArrived={arrived}
        onAgentAway={setAgentAway}
        wordsLabel={t("words.label")}
        nameLabels={{ zone: t("words.nameZone"), section: t("words.nameSection") }}
        onRenameScreen={onRenameScreen}
        onWordsSetApart={() => toast.info(t("words.setApart"))}
        agentMark={t("agentMark")}
        packages={packages}
        filesSeal={filesSeal}
        useScreen={useScreenLabels}
        video={videoLabels}
        onScreenEdits={(id, input) => void writeEdits(id, input)}
        onElement={onElement}
        onElementStyle={onElementStyle}
      />
      {isAgentAway ? <AgentAway onFollow={() => engine?.followAgents()} /> : null}
      {empty ? (
        <div className="pointer-events-none absolute inset-0 grid place-items-center p-6">
          <div className="flex max-w-sm flex-col items-center gap-1 rounded-surface board-surface p-5 text-center">
            <p className="type-heading">{t("emptyPage.title")}</p>
            <p className="type-body text-muted-foreground">{t("emptyPage.description")}</p>
            {/* A screen is written by an agent alone: who may arrange is shown the way to link one. */}
            {readOnly ? null : (
              <div className="pointer-events-auto mt-3 flex flex-wrap justify-center gap-2">
                <Link href="/settings/agents" className={buttonVariants({ size: "sm" })}>
                  <Plug aria-hidden />
                  {t("emptyPage.link")}
                </Link>
                {kit}
              </div>
            )}
          </div>
        </div>
      ) : null}
      <p role="status" className="sr-only">
        {refusal ? t(`refusal.${refusalKey(refusal.reason)}`) : ""}
      </p>
      <p
        role="alert"
        data-image-failure=""
        className={cn(
          "pointer-events-none absolute start-1/2 bottom-20 max-w-sm -translate-x-1/2 rounded-surface bg-foreground px-3 py-2 type-caption text-background",
          image.failure ? "" : "sr-only",
        )}
      >
        {image.failure ?? ""}
      </p>
      {image.sending ? (
        <p
          role="status"
          className="absolute start-1/2 bottom-20 -translate-x-1/2 rounded-surface board-surface px-3 py-2 type-caption text-muted-foreground"
        >
          {t("imageSending", image.sending)}
        </p>
      ) : null}
      {image.videoSent !== null ? (
        <p
          role="status"
          data-video-sending=""
          className="absolute start-1/2 bottom-20 -translate-x-1/2 rounded-surface board-surface px-3 py-2 type-caption text-muted-foreground tabular-nums"
        >
          {t("video.sending", { percent: Math.round(image.videoSent * 100) })}
        </p>
      ) : null}
      {refusal ? (
        <p
          aria-hidden
          className="pointer-events-none fixed z-50 max-w-64 rounded-surface bg-foreground px-3 py-2 type-caption text-background"
          style={{ left: refusal.x + 12, top: refusal.y + 12 }}
        >
          {t(`refusal.${refusalKey(refusal.reason)}`)}
        </p>
      ) : null}
      {readOnly ? null : (
        <SaveStatus
          status={changes.status}
          savedAt={changes.savedAt}
          refused={refusedShown}
          onRetry={() => void changes.send()}
        />
      )}
    </>
  );
}

const refusalKey = (reason: Refusal["reason"]) =>
  reason === "PARENT_CYCLE" ? reason : "SECTION_TOO_DEEP";

/**
 * What became of the person's last change. A board saves as it is drawn, so a change that went
 * through is drawn nowhere: it is said to a screen reader alone. "Offline" and the failure,
 * which keeps the change on screen and offers Réessayer (BRD-10), are the two a person sees.
 */
function SaveStatus({
  status,
  savedAt,
  refused,
  onRetry,
}: {
  status: ReturnType<typeof usePageChanges>["status"];
  savedAt: Date | null;
  /** A batch the server refused for good, the page read again: said for a moment. */
  refused: boolean;
  onRetry: () => void;
}) {
  const t = useTranslations("boards.board");
  const format = useFormatter();
  const kept = status === "failed" || status === "offline";
  const text =
    status === "offline"
      ? t("save.offline")
      : status === "failed"
        ? t("save.failed")
        : refused
          ? t("save.refused")
          : status === "saving" || status === "waiting"
            ? t("save.saving")
            : savedAt
              ? t("save.saved", { time: format.dateTime(savedAt, { timeStyle: "short" }) })
              : t("save.upToDate");
  return (
    <div
      role="status"
      className={
        kept || refused
          ? "absolute end-3 bottom-3 flex items-center gap-2 rounded-surface board-surface px-3 py-2 type-caption text-destructive-text"
          : "sr-only"
      }
    >
      {text}
      {kept ? (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          {t("retry")}
        </Button>
      ) : null}
    </div>
  );
}
