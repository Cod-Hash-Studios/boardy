"use client";

import { usePlayPresence } from "@app/data/modules/live/hooks";
import { usePlay } from "@app/data/modules/screens/hooks";
import { useVersionPlay } from "@app/data/modules/versions/hooks";
import type { BoardDTO, BoardPlayDTO } from "@app/types/modules/boards/dto";
import { ChevronDown, Expand, MessageSquare, Play, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { NothingToShow, QueryState } from "@/components/query-state";
import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Hint } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { BESIDE, useBoardPreferences } from "@/stores/board-preferences";
import type { BoardControls } from "../canvas/board-controls";
import { FORMATS } from "./play-choices";
import { PlayDevices } from "./play-devices";
import { PlayDrawn } from "./play-drawn";
import { type PlayedVersion, usePlayedVersion, VersionMenu } from "./play-film";
import { choicesOf, kindOf, type ScreenKind } from "./play-journeys";
import { usePlayer } from "./play-player";
import { PlayRemarks } from "./play-remarks";
import type { PlayReview } from "./play-stage";
import { AT_ONCE } from "./play-trail";
import { DEVICES, isDevice, playAtOf, playQueryOf } from "./play-view";

/** The room around it, and between it and the board. */
const MARGIN = 12;

/** How wide it is: as its person made it, else as suits what it shows, the board keeping the room it needs. */
const widthOf = (kind: ScreenKind, kept: number | null) =>
  `clamp(${BESIDE.least}px, ${kept === null ? BESIDE.usual[kind] : `${kept}px`}, calc(100vw - ${BESIDE.board}px))`;

/** What the prototype is played on, as its address says it: known before its screens are read. */
function useKindPlayed({ page }: BoardDTO): ScreenKind {
  const search = useSearchParams();
  const { as, screen } = playAtOf((word) => search.get(word));
  if (as && isDevice(as)) return kindOf(DEVICES[as].w);
  const shown = page.screens.find(({ id }) => id === screen) ?? page.screens[0];
  return shown ? kindOf(shown.w) : "computer";
}

interface BesideProps {
  board: BoardDTO;
  engine: BoardControls | null;
  /** The colour its person has for the others, which marks the screen played. */
  colour: string;
  onWhole: (screenId: string) => void;
  onClose: (screenId: string) => void;
  /** `comments`' layer over it; none for who may not comment. */
  comments: PlayReview["comments"];
}

/**
 * A board and its prototype side by side (PRO-27). The board's bars and panels keep to the width left;
 * its canvas goes on under the prototype, which is glass, and fits what it shows beside it.
 */
export function BesideBoard({
  open,
  ground,
  children,
  ...beside
}: BesideProps & { open: boolean; ground: string | null; children: ReactNode }) {
  const { board, engine } = beside;
  const kind = useKindPlayed(board);
  const width = widthOf(
    kind,
    useBoardPreferences((preferences) => preferences.beside[kind]),
  );
  const [kept, setKept] = useState(open);
  if (open && !kept) setKept(true);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (open) return;
    let isBack = false;
    const leaving = panel.current?.getAnimations?.() ?? [];
    void Promise.allSettled(leaving.map((one) => one.finished)).then(() => {
      if (!isBack) setKept(false);
    });
    return () => {
      isBack = true;
    };
  }, [open]);
  // Before the prototype asks for its first screen: the view goes to it in the room it has.
  useLayoutEffect(() => {
    const pane = panel.current;
    if (!open || !pane || !engine) return;
    const leave = () => engine.leaveAside(pane.offsetWidth + MARGIN);
    leave();
    const resized = new ResizeObserver(leave);
    resized.observe(pane);
    return () => {
      resized.disconnect();
      engine.leaveAside(0);
    };
  }, [open, engine]);
  return (
    <div
      className="relative h-dvh overflow-hidden bg-backdrop"
      style={ground ? { backgroundColor: ground } : undefined}
    >
      <div
        className="relative isolate h-full"
        style={
          open
            ? ({
                width: `calc(100% - ${width} - ${MARGIN}px)`,
                "--board-aside": `calc(${width} + ${MARGIN}px)`,
              } as CSSProperties)
            : undefined
        }
      >
        {children}
      </div>
      {kept ? (
        <div
          ref={panel}
          inert={!open}
          className={cn(
            "absolute inset-y-3 end-3 z-10",
            open
              ? "duration-(--duration-base) ease-out animate-in fade-in-0 slide-in-from-right-16"
              : "fill-mode-forwards duration-(--duration-fast) ease-in animate-out fade-out-0 slide-out-to-right-16",
          )}
          style={{ width }}
        >
          <Width kind={kind} />
          <PlayBeside {...beside} isOpen={open} />
        </div>
      ) : null}
    </div>
  );
}

/** The edge that sets its width: dragged, or by the arrows once it has the keyboard. */
function Width({ kind }: { kind: ScreenKind }) {
  const t = useTranslations("boards.play.beside");
  const edge = useRef<HTMLDivElement>(null);
  const kept = useBoardPreferences((preferences) => preferences.beside[kind]);
  const setWidth = useBoardPreferences((preferences) => preferences.setBeside);
  const [width, setMeasured] = useState<number | null>(null);
  const now = () =>
    Math.round(edge.current?.parentElement?.getBoundingClientRect().width ?? BESIDE.least);
  // biome-ignore lint/correctness/useExhaustiveDependencies: what it is as laid, once either changed it.
  useLayoutEffect(() => setMeasured(now()), [kept, kind]);
  const set = (next: number) => {
    const most = Math.max(BESIDE.least, window.innerWidth - BESIDE.board);
    setWidth(kind, Math.round(Math.min(most, Math.max(BESIDE.least, next))));
  };
  const drag = (event: PointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      set(window.innerWidth - MARGIN - event.clientX);
  };
  const press = (event: KeyboardEvent) => {
    const step = event.key === "ArrowLeft" ? 24 : event.key === "ArrowRight" ? -24 : 0;
    if (step === 0) return;
    event.preventDefault();
    // The last one asked, which may not be laid yet when the arrow is held.
    set((useBoardPreferences.getState().beside[kind] ?? now()) + step);
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a rule sets no width; this is the APG's window splitter.
    <div
      ref={edge}
      role="separator"
      aria-orientation="vertical"
      aria-label={t("resize")}
      aria-valuenow={width ?? undefined}
      aria-valuemin={BESIDE.least}
      tabIndex={0}
      onPointerDown={(event) => {
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={drag}
      onKeyDown={press}
      className="group/width absolute inset-y-0 -start-3 z-10 grid w-3 cursor-ew-resize touch-none place-items-center outline-none"
    >
      <span
        aria-hidden
        className="h-12 w-1 rounded-full bg-foreground opacity-0 transition-opacity group-hover/width:opacity-40 group-focus-visible/width:opacity-100 group-active/width:opacity-60"
      />
    </div>
  );
}

function PlayBeside(props: BesideProps & { isOpen: boolean }) {
  const { board } = props;
  const t = useTranslations("boards.play");
  const play = usePlay(board.id, board.page.id);
  const version = usePlayedVersion(board.id, board.page.id);
  const then = useVersionPlay(board.id, version.version, board.page.id);
  const section = useRef<HTMLElement>(null);
  // Opened from a panel that closes: the keyboard goes on from here.
  useEffect(() => section.current?.focus({ preventScroll: true }), []);
  return (
    <section
      ref={section}
      tabIndex={-1}
      aria-label={t("beside.title")}
      className="relative size-full overflow-hidden rounded-window clear-surface outline-none"
    >
      <QueryState
        query={version.version ? then : play}
        skeleton={<Skeleton decorative className="size-full rounded-window" />}
        error={t("loadError")}
      >
        {(loaded) =>
          loaded.screens.length > 0 ? (
            <Beside {...props} play={loaded} version={version} />
          ) : (
            <NothingToShow
              icon={Play}
              title={t("emptyTitle")}
              description={t("emptyDescription")}
              className="m-4 rounded-surface board-surface"
            />
          )
        }
      </QueryState>
    </section>
  );
}

function Beside({
  board,
  engine,
  colour,
  onWhole,
  onClose,
  isOpen,
  comments,
  play,
  version,
}: BesideProps & {
  play: BoardPlayDTO;
  isOpen: boolean;
  version: PlayedVersion;
}) {
  const t = useTranslations("boards.play");
  const presence = usePlayPresence(board.id, board.page.id);
  const [isRemarking, setRemarking] = useState(false);
  const player = usePlayer(
    {
      screens: play.screens,
      prototype: play.prototype,
      flows: play.flows,
      hrefOf: (to) => ({
        pathname: "/boards/[boardId]",
        params: { boardId: board.id },
        query: {
          page: board.page.id,
          beside: "1",
          ...(version.version ? { version: version.version } : {}),
          ...playQueryOf(to),
        },
      }),
      presence,
    },
    true,
  );
  const { at, devices, journeys, journey, index, screen, over, seen, show, played, place } = player;
  // PRO-26: the same journeys as Play offers, those that have a screen for what it is played on.
  const drawnFor = kindOf(screen.w);
  const choices = choicesOf(journeys).filter(({ screens }) => screens[drawnFor].length > 0);
  const chosen =
    choices.find(({ screens }) => screens[drawnFor].includes(screen))?.journey ?? journey;

  // The board follows what is played, and shows here the screen pressed on it.
  useEffect(() => engine?.play(isOpen ? seen : null, colour), [isOpen, engine, seen, colour]);
  useEffect(() => () => engine?.play(null, ""), [engine]);
  const pressed = useEffectEvent((id: string) => {
    if (isOpen && id !== seen && play.screens.some((one) => one.id === id))
      show(id, AT_ONCE, {}, true);
  });
  useEffect(() => engine?.onScreen((id) => pressed(id)), [engine]);

  const nameOf = (one: { name: string }) => one.name || t("choices.page");
  const round = cn(buttonVariants({ variant: "ghost", size: "icon" }), "rounded-full");
  return (
    <div className="absolute inset-0 isolate flex flex-col gap-4 p-4">
      <div className="relative flex items-center gap-2">
        {choices.length > 1 ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={t("beside.journey", { name: nameOf(chosen) })}
              className={cn(
                buttonVariants({ variant: "ghost" }),
                "min-w-0 shrink rounded-full board-surface",
              )}
            >
              <span className="truncate">{nameOf(chosen)}</span>
              <ChevronDown aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuRadioGroup
                value={chosen.id ?? ""}
                onValueChange={(id) => {
                  const next = choices.find((one) => (one.journey.id ?? "") === id);
                  const first = next?.screens[drawnFor][0];
                  if (first) show(first.id, AT_ONCE, {}, true);
                }}
              >
                {choices.map(({ journey: one }) => (
                  <DropdownMenuRadioItem key={one.id ?? ""} value={one.id ?? ""}>
                    {nameOf(one)}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <p className="min-w-0 truncate rounded-full board-surface px-4 py-2 type-body-strong">
            {nameOf(chosen)}
          </p>
        )}
        <VersionMenu boardId={board.id} screenId={screen.id} played={version} />
        <ToggleGroup
          type="single"
          size="sm"
          aria-label={t("drawnFor.label")}
          value={player.kind}
          onValueChange={(kind) => kind && player.showFor(kind as ScreenKind)}
          className="ms-auto shrink-0 rounded-full board-surface p-1"
        >
          {FORMATS.map(({ kind, icon: Icon }) => (
            <Hint key={kind} label={t(`drawnFor.${kind}`)} side="bottom">
              <ToggleGroupItem
                value={kind}
                aria-label={t(`drawnFor.${kind}`)}
                className="rounded-full not-data-pressed:text-muted-foreground"
              >
                <Icon aria-hidden />
              </ToggleGroupItem>
            </Hint>
          ))}
        </ToggleGroup>
        <div className="flex shrink-0 rounded-full board-surface">
          {comments ? (
            <Hint label={t("comment")} side="bottom">
              <button
                type="button"
                aria-pressed={isRemarking}
                className={cn(round, isRemarking && "bg-secondary")}
                onClick={() => setRemarking(!isRemarking)}
              >
                <MessageSquare aria-hidden />
              </button>
            </Hint>
          ) : null}
          <Hint label={t("run")} side="bottom">
            <button type="button" className={round} onClick={() => onWhole(seen)}>
              <Expand aria-hidden />
            </button>
          </Hint>
          <Hint label={t("beside.close")} side="bottom">
            <button type="button" className={round} onClick={() => onClose(seen)}>
              <X aria-hidden />
            </button>
          </Hint>
        </div>
      </div>
      <div className="relative flex min-h-0 flex-1">
        {devices.length > 0 ? (
          <PlayDevices played={played} devices={devices} turned={at.turned} />
        ) : (
          <PlayDrawn played={played} />
        )}
        {comments && isRemarking && !over ? (
          <PlayRemarks
            key={screen.id}
            boardId={board.id}
            screen={screen}
            place={place}
            version={version.version}
            onClose={() => setRemarking(false)}
          >
            {comments}
          </PlayRemarks>
        ) : null}
      </div>
      <p aria-live="polite" className="sr-only">
        {t("where", { title: screen.title, index: index + 1, count: journey.screens.length })}
      </p>
    </div>
  );
}
