"use client";

import type { DrawnWarning } from "@app/types/modules/boards/enums";
import type { EditScreenInput } from "@app/types/modules/screens/inputs";
import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { LoadingTrack } from "@/components/loading-track";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { inkOn } from "@/lib/color";
import { reportError } from "@/lib/observability";
import { cn } from "@/lib/utils";
import { useBoardView } from "@/stores/board-view";
import { useNoGpuToast } from "../components/use-no-gpu-toast";
import { useWarningSentence } from "../components/use-warning-sentence";
import type { Refusal } from "../engine/changes";
import type { ScreenElements } from "../engine/element-outlines";
import type { PageStore } from "../engine/page-store";
import type { UseLabels } from "../engine/use-control";
import type { VideoLabels } from "../engine/video-layer";
import { mountWarningMark } from "../engine/warning-mark";
import type { BoardControls, CanvasTool } from "./board-controls";
import { EditingBoard } from "./editing-board";
import type { LiveScreensOptions } from "./live-screens";
import type { ScreenHandsOptions } from "./screen-hands";
import type { Sending } from "./sending";
import { WordsBar } from "./words-bar";
import type { WordsSelected } from "./words-editing";

export interface EditingCanvasProps {
  /** The board the page is of, for who arranges: what is cut there is pasted on its other pages (BRD-72). */
  boardId?: string;
  /** The page shown: one store per page, so a new page opens a new canvas. */
  store: PageStore;
  tool: CanvasTool;
  readOnly?: boolean;
  /** The names a zone and a section drawn take until renamed. */
  names?: { zone: string; section: string };
  /** What a visitor's cursor is named, a public link's reader having no name (BRD-08). */
  visitorName?: string;
  /** A screen the board opens framed on (`?screen=`). */
  focus?: string;
  /** What the board's pages are drawn on (BRD-42); absent or null for the page's own, a light one. */
  background?: string | null;
  /** What a screen reader calls the canvas. */
  label?: string;
  /** What it calls the field words are typed in, and the one a zone's or a section's name is. */
  wordsLabel?: string;
  nameLabels?: { zone: string; section: string };
  /** The board once open, for the shell's zoom and its panels; null once it left. */
  onEngine?: (engine: BoardControls | null) => void;
  /** It took another tool by itself. */
  onTool?: (tool: CanvasTool) => void;
  /** A gesture the page refused, and where the pointer let go (client coordinates). */
  onRefusal?: (refusal: Refusal, at: { x: number; y: number }) => void;
  /** Files dropped or pasted on the board, where they should sit (BRD-06). */
  onFiles?: (files: readonly File[], at: { x: number; y: number }) => void;
  /** What was cut on another page is pasted on this one (BRD-72). */
  onSent?: (sending: Sending) => void;
  /** Something was cut that stays where it is until it is pasted. */
  onCut?: () => void;
  /** Images a gesture removed from the page, how many, and the entry of the history that undoes it. */
  onImagesRemoved?: (count: number, entryId: string) => void;
  /** That entry can no longer be undone by its toast. */
  onRemovalEnded?: (entryId: string) => void;
  /** Screens a read brought, none of them in view; null once one is. */
  onArrived?: (ids: ReadonlySet<string> | null) => void;
  /** An agent writes out of view, or no longer (BRD-74). */
  onAgentAway?: (isAway: boolean) => void;
  onWordsSetApart?: () => void;
  /** A screen's name pressed twice (BRD-05). */
  onRenameScreen?: (screenId: string) => void;
  /** What follows the name of a screen an agent just wrote (BRD-07). */
  agentMark?: string;
  /** What the control that uses a screen in place is called. */
  useScreen?: UseLabels;
  /** What a video's controls say. */
  video?: VideoLabels;
  /** Elements of the screen in use changed by hand (BRD-50). */
  onScreenEdits?: (screenId: string, input: EditScreenInput) => void;
  /** The elements outlined in a screen's page changed (BRD-50). */
  onElement?: (screenId: string, elements: ScreenElements) => void;
  /** An element's space or corners set by its handles (BRD-67). */
  onElementStyle?: ScreenHandsOptions["onElementStyle"];
  /** The board's reads of its pages kept on the machine. */
  packages?: LiveScreensOptions["packages"];
  /** The board's `filesSeal`, from each read of it. */
  filesSeal?: string;
}

type Told<Event extends keyof EditingCanvasProps> = NonNullable<EditingCanvasProps[Event]>;

/** Who only looks draws and names nothing. */
const UNNAMED = { zone: "", section: "" };

/**
 * The board's canvas (decision 0037). It reads and writes the page through `store` alone; the camera
 * and the selection go to `useBoardView`, never the URL. One that cannot open, or stops drawing, says
 * so in its place and opens again when asked: the page's changes are the store's, none is lost.
 */
export function EditingCanvas({
  boardId = "",
  store,
  tool,
  readOnly = false,
  names = UNNAMED,
  visitorName = "",
  focus,
  background,
  label,
  onEngine,
  onTool,
  onRefusal,
  onFiles,
  onSent,
  onCut,
  onImagesRemoved,
  onRemovalEnded,
  onArrived,
  onAgentAway,
  wordsLabel = "",
  nameLabels = UNNAMED,
  onWordsSetApart,
  onRenameScreen,
  agentMark,
  useScreen,
  video,
  onScreenEdits,
  onElement,
  onElementStyle,
  packages,
  filesSeal,
}: EditingCanvasProps) {
  const host = useRef<HTMLDivElement>(null);
  const [board, setBoard] = useState<EditingBoard | null>(null);
  const [words, setWords] = useState<WordsSelected | null>(null);
  const [hasFailed, setFailed] = useState(false);
  /** Each opening of the board, the first and those asked for after a failure. */
  const [opening, setOpening] = useState(0);
  const t = useTranslations();
  const announce = useEffectEvent((opened: EditingBoard | null) => {
    setBoard(opened);
    onEngine?.(opened);
  });
  const fail = useEffectEvent((error: unknown) => {
    reportError("the board's canvas failed", error);
    setFailed(true);
  });
  const sentenceOf = useWarningSentence();
  const markWarnings = useEffectEvent((where: HTMLElement, warnings: readonly DrawnWarning[]) =>
    mountWarningMark(where, sentenceOf(warnings)),
  );
  const options = useEffectEvent(() => ({
    boardId,
    tool,
    readOnly,
    names,
    visitorName,
    focus,
    wordsLabel,
    nameLabels,
    video,
    live: { agentMark, useScreen, packages, filesSeal },
  }));
  const refuse = useEffectEvent<Told<"onRefusal">>((refusal, at) => onRefusal?.(refusal, at));
  const place = useEffectEvent<Told<"onFiles">>((files, at) => onFiles?.(files, at));
  const sent = useEffectEvent<Told<"onSent">>((sending) => onSent?.(sending));
  const cut = useEffectEvent(() => onCut?.());
  const removed = useEffectEvent<Told<"onImagesRemoved">>((many, id) =>
    onImagesRemoved?.(many, id),
  );
  const ended = useEffectEvent<Told<"onRemovalEnded">>((id) => onRemovalEnded?.(id));
  const arrived = useEffectEvent<Told<"onArrived">>((ids) => onArrived?.(ids));
  const away = useEffectEvent<Told<"onAgentAway">>((isAway) => onAgentAway?.(isAway));
  const setApart = useEffectEvent(() => onWordsSetApart?.());
  const renamed = useEffectEvent<Told<"onRenameScreen">>((id) => onRenameScreen?.(id));
  const outlined = useEffectEvent<Told<"onElement">>((id, elements) => onElement?.(id, elements));
  const styled = useEffectEvent<Told<"onElementStyle">>((id, style) => onElementStyle?.(id, style));
  const edited = useEffectEvent<Told<"onScreenEdits">>((id, input) => onScreenEdits?.(id, input));
  const saySlow = useNoGpuToast();
  const slowed = useEffectEvent(() => saySlow());
  const took = useEffectEvent((taken: CanvasTool) => onTool?.(taken));

  useEffect(() => {
    void opening;
    const element = host.current;
    if (!element) return;
    let opened: EditingBoard | null = null;
    let left = false;
    const { pageId } = store.read();
    const kept = useBoardView.getState().cameras[pageId];
    const worker = new Worker(new URL("./tile.worker.ts", import.meta.url), { type: "module" });
    const { live, ...rest } = options();
    EditingBoard.open(element, {
      ...rest,
      live: { ...live, markWarnings },
      store,
      // The view's store keeps the page's scroll, the opposite of the point the view starts from.
      camera: kept ? { x: -kept.x, y: -kept.y, zoom: kept.zoom } : null,
      worker,
      onCamera: ({ x, y, zoom }) =>
        useBoardView.getState().setCamera(pageId, { x: -x, y: -y, zoom }),
      onSelection: (ids) => useBoardView.getState().setSelection(ids),
      onTool: took,
      onRefusal: refuse,
      onFiles: place,
      onSent: sent,
      onCut: cut,
      onImagesRemoved: removed,
      onRemovalEnded: ended,
      onArrived: arrived,
      onAgentAway: away,
      onWords: setWords,
      onRenameScreen: renamed,
      onWordsSetApart: setApart,
      onScreenEdits: edited,
      onElement: outlined,
      onElementStyle: styled,
      // Closed at once: its keys and its tools would go on changing a page nobody sees.
      onFailed: (error) => {
        opened?.close();
        opened = null;
        announce(null);
        fail(error);
      },
      onNoGpu: slowed,
    }).then(
      (made) => {
        if (left) return made.close();
        opened = made;
        announce(made);
      },
      (error: unknown) => {
        worker.terminate();
        if (!left) fail(error);
      },
    );
    return () => {
      left = true;
      opened?.close();
      announce(null);
      setWords(null);
      useBoardView.getState().setSelection([]);
    };
  }, [store, opening]);

  useEffect(() => {
    board?.setTool(tool, readOnly);
  }, [board, tool, readOnly]);

  useEffect(() => {
    if (filesSeal) board?.setFilesSeal(filesSeal);
  }, [board, filesSeal]);

  // The tokens are read again once the board's own ground is on the page.
  useEffect(() => {
    void background;
    board?.repaint();
  }, [board, background]);

  // A board with a ground of its own keeps the scheme that reads on it (BRD-42).
  const scheme = background ? (inkOn(background) === "light" ? "dark" : "light") : undefined;
  return (
    <div
      // Under what is beside the board too (PRO-27), which is glass.
      className={cn("relative isolate h-full overflow-hidden bg-backdrop", scheme)}
      style={{
        width: "calc(100% + var(--board-aside, 0px))",
        ...(background ? { backgroundColor: background } : {}),
      }}
    >
      <div
        ref={host}
        data-board-canvas=""
        role="application"
        aria-label={label}
        // Pressed or tabbed to, it hears the board's keys.
        // biome-ignore lint/a11y/noNoninteractiveTabindex: an application is worked by its keys.
        tabIndex={0}
        className="relative isolate size-full touch-none select-none overflow-hidden bg-inherit outline-none focus-visible:focus-ring focus-visible:ring-inset focus-visible:ring-ring"
      />
      {words ? <WordsBar {...words} onLeave={() => board?.leaveWords()} /> : null}
      {hasFailed ? (
        <div
          role="alert"
          className="absolute inset-0 flex flex-col items-center justify-center gap-(--spacing-form) bg-inherit px-(--spacing-card) text-center text-balance text-foreground"
        >
          <p className="max-w-xs type-body">{t("boards.board.loadError")}</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setFailed(false);
              setOpening((was) => was + 1);
            }}
          >
            {t("common.retry")}
          </Button>
        </div>
      ) : board ? null : (
        <div
          aria-hidden
          data-board-loading=""
          className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-(--spacing-card) bg-inherit"
        >
          <Logo name={false} markClassName="size-10" />
          <LoadingTrack />
        </div>
      )}
    </div>
  );
}
