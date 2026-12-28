import type { PlayScreenDTO } from "@app/types/modules/boards/dto";
import type { ScreenLink, ScreenSide } from "@app/types/modules/screens/channel";
import { useTranslations } from "next-intl";
import {
  addTransitionType,
  type ReactNode,
  startTransition,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  ViewTransition,
} from "react";
import { cn } from "@/lib/utils";
import { isMac } from "../engine/keys";
import { PlayFrame } from "./play-frame";
import type { PlayPlace } from "./play-place";
import type { PlayState } from "./play-state";
import type { Move } from "./play-trail";

/** What the player shows, and what its pages ask of it. */
export interface Played {
  screen: PlayScreenDTO;
  /** The state it is in (PRO-23). */
  when: string | null;
  /** How it takes the place of the one before (PRO-14). */
  move: Move;
  /** The screens whose pages are held beside it, unseen: the one before it, and those it leads to. */
  near: readonly PlayScreenDTO[];
  /** The screen laid over it, and where (PRO-15). */
  over: { screen: PlayScreenDTO; side: ScreenSide } | null;
  /** What its screens share, every one of them, for as long as it is played (PRO-16). */
  state: PlayState;
  /** Where its page stands, for what is laid over it. */
  place?: PlayPlace | undefined;
  onOpen: (link: ScreenLink) => void;
  /** Its page went to another of its states. */
  onWhen: (when: string | null) => void;
  /** Takes away the screen laid over. */
  onClose: () => void;
}

/** How long the screen before stays for the next one's page: past it, the next shows as it is. */
const LOAD_MS = 2000;
/** And for one held ready beside it, to hear what the screens share before it shows. */
const HEAR_MS = 30;

/** The classes of each transition, whose pictures `globals.css` moves, cut as their window is. */
const movesIn = (cut: "play-cut" | "play-cut play-round") =>
  ({
    fade: `${cut} play-fade`,
    push: `${cut} play-push`,
    back: `${cut} play-back`,
    none: "none",
    default: "none",
  }) satisfies Record<Move["how"] | "default", string>;
const MOVES = { whole: movesIn("play-cut"), round: movesIn("play-cut play-round") };

/**
 * The screen on show, and the one asked for while it loads unseen under it: it takes the place once
 * each of the `windows` it is played in has its page, so nothing is blank between two screens.
 */
export function usePlayed({ screen, move }: Played, windows = 1) {
  const [shown, setShown] = useState(screen);
  const coming = shown.id === screen.id ? null : screen;
  // The same screen read again: written since, or its address signed anew.
  if (!coming && shown !== screen) setShown(screen);
  /** The windows each screen has its page in. */
  const ready = useRef(new Map<string, Set<number>>());
  const isReady = (id: string) => (ready.current.get(id)?.size ?? 0) >= windows;
  const take = useEffectEvent(() =>
    startTransition(() => {
      addTransitionType(move.how);
      setShown(screen);
    }),
  );
  const waitFor = useEffectEvent((id: string) => (isReady(id) ? HEAR_MS : LOAD_MS));
  const comingId = coming?.id;
  useEffect(() => {
    if (!comingId) return;
    const late = setTimeout(take, waitFor(comingId));
    return () => clearTimeout(late);
  }, [comingId]);
  return {
    on: coming ? shown : screen,
    coming,
    onReady: (window: number, id: string) => {
      const known = isReady(id);
      ready.current.set(id, new Set(ready.current.get(id)).add(window));
      if (id === comingId && !known && isReady(id)) take();
    },
    onGone: (window: number, id: string) => void ready.current.get(id)?.delete(window),
  };
}

/** What a transition moves: the pictures of what it holds, before and after, cut as it is. */
export function Moving({ children, whole }: { children: ReactNode; whole?: boolean }) {
  return (
    <ViewTransition update={whole ? MOVES.whole : MOVES.round} default="none">
      {children}
    </ViewTransition>
  );
}

const still = () => () => {};
const redraws = () => "userAgentData" in navigator && isMac();
const unknown = () => false;

/**
 * Draws a page of a size, smaller. Under a transform, Chromium on a Mac redraws a part of the page, as
 * a hover does, with the blur of its own `backdrop-filter` at its full size, over it: no test sees it,
 * a browser with no window does not. Its `zoom` reaches the page in a frame, which then draws itself
 * at the size it is shown, cut to the display's points: up to the next one, or the page's window
 * would be a pixel short of the size it was drawn for.
 */
function useScaled(size: { w: number; h: number } | undefined, scale: number) {
  const zooms = useSyncExternalStore(still, redraws, unknown);
  if (!size) return;
  if (!zooms) return { width: size.w, height: size.h, transform: `scale(${scale})` };
  const points = scale * devicePixelRatio;
  const whole = (side: number) => Math.ceil(side * points - 1e-6) / points;
  return { width: whole(size.w), height: whole(size.h), zoom: scale };
}

/** A window a screen is played in: the whole one, or of a size of its own drawn at a scale. */
export function PlayWindow({
  played: { over, state, place, when, move, near, onOpen, onWhen, onClose },
  on,
  coming,
  onReady,
  onGone,
  sizeOf,
  scale = 1,
  square = false,
  titleOf = (screen) => screen.title,
  run,
}: {
  played: Played;
  on: PlayScreenDTO;
  coming: PlayScreenDTO | null;
  /** A screen has its page there, or has it no more. */
  onReady: (id: string) => void;
  onGone: (id: string) => void;
  /** A screen's own size there; none, all of what holds it. */
  sizeOf?: (screen: PlayScreenDTO) => { w: number; h: number };
  scale?: number;
  /** Its corners are those of what it fills. */
  square?: boolean;
  titleOf?: (screen: PlayScreenDTO) => string;
  run: boolean;
}) {
  const size = sizeOf?.(on);
  const scaled = useScaled(size, scale);
  const pages = useRef<HTMLDivElement>(null);
  const held = new Map(
    [...near, ...(coming ? [coming] : []), on].map((one) => [one.id, one] as const),
  );
  return (
    <div
      ref={place?.hold}
      className={cn("relative overflow-clip", size ? !square && "rounded-surface" : "size-full")}
      style={size && { width: size.w * scale, height: size.h * scale }}
    >
      <div className={cn("relative origin-top-left", !size && "size-full")} style={scaled}>
        <div ref={pages} inert={over !== null} className="size-full">
          {/* In one order whatever shows: a frame moved among the others loads its page again. */}
          {[...held.values()].sort(byId).map((screen) => {
            const own = sizeOf?.(screen);
            const isOn = screen.id === on.id;
            const isAsked = screen.id === (coming ?? on).id;
            return (
              <PlayFrame
                key={screen.id}
                screen={screen}
                state={state}
                title={titleOf(screen)}
                run={run}
                part={isOn ? "shown" : isAsked ? "coming" : "near"}
                when={isAsked ? when : null}
                back={move.back}
                // Heard while it is the one on show, and nothing lies over it.
                onOpen={isOn && !over ? onOpen : undefined}
                onWhen={isOn && isAsked ? onWhen : undefined}
                onShown={() => onReady(screen.id)}
                onGone={() => onGone(screen.id)}
                place={isOn ? place : undefined}
                className={cn("absolute start-0 top-0", !own && "size-full", !isOn && "invisible")}
                {...(own && { style: { width: own.w, height: own.h } })}
              />
            );
          })}
        </div>
        <PlayOver
          over={over}
          state={state}
          run={run}
          titleOf={titleOf}
          onOpen={onOpen}
          onClose={onClose}
          under={() =>
            pages.current?.querySelector<HTMLIFrameElement>("iframe:not(.invisible)") ?? null
          }
        />
      </div>
    </div>
  );
}

const byId = (a: PlayScreenDTO, b: PlayScreenDTO) => (a.id < b.id ? -1 : 1);

/** Where a side lays its screen: along its edge, all of it, or at its own size in the middle. */
const SIDES: Record<ScreenSide, { place: string; motion: string; view: ScrollLogicalPosition }> = {
  center: {
    place: "inset-0 m-auto max-h-full max-w-full rounded-surface",
    motion: "fade-in-0 fade-out-0 zoom-in-95 zoom-out-95",
    view: "center",
  },
  bottom: {
    place: "inset-x-0 bottom-0 max-h-full rounded-t-surface",
    motion: "slide-in-from-bottom slide-out-to-bottom",
    view: "end",
  },
  left: {
    place: "inset-y-0 left-0 max-w-full rounded-r-surface",
    motion: "slide-in-from-left slide-out-to-left",
    view: "start",
  },
  right: {
    place: "inset-y-0 right-0 max-w-full rounded-l-surface",
    motion: "slide-in-from-right slide-out-to-right",
    view: "start",
  },
};

/**
 * The screen laid over the one on show (PRO-15), on a veil that closes it as pressed: it comes in once
 * it has its page, and is kept until it has left. The keyboard goes into it from the page under it,
 * and back there.
 */
function PlayOver({
  over,
  state,
  run,
  titleOf,
  onOpen,
  onClose,
  under,
}: Pick<Played, "over" | "state" | "onOpen" | "onClose"> & {
  run: boolean;
  titleOf: (screen: PlayScreenDTO) => string;
  /** The page it lies over. */
  under: () => HTMLIFrameElement | null;
}) {
  const t = useTranslations("boards.play");
  const [kept, setKept] = useState(over);
  if (over && over !== kept) setKept(over);
  const [ready, setReady] = useState<string | null>(null);
  const layer = useRef<HTMLDivElement>(null);
  /** Whether the page under it had the keyboard as it opened. */
  const held = useRef(false);
  const open = over !== null;
  const shown = open && ready === over.screen.id;
  const view = over ? SIDES[over.side].view : "start";
  const base = useEffectEvent(under);
  useLayoutEffect(() => {
    const laid = layer.current;
    if (!laid) return;
    const frame = laid.querySelector("iframe");
    // At its own size, a screen may go on past the window: what is laid over it is brought in sight.
    if (shown) laid.scrollIntoView({ block: view });
    // Firefox takes the keyboard from the page under it, inert, before this one shows.
    const isUnder = base() === document.activeElement;
    if (open && isUnder) held.current = true;
    if (shown && held.current && (isUnder || document.activeElement === document.body))
      frame?.focus({ preventScroll: true });
    if (open) return;
    held.current = false;
    if (frame === document.activeElement) base()?.focus({ preventScroll: true });
    let left = false;
    const leaving = laid.getAnimations?.({ subtree: true }) ?? [];
    void Promise.allSettled(leaving.map((one) => one.finished)).then(() => {
      if (left) return;
      setKept(null);
      setReady(null);
    });
    return () => {
      left = true;
    };
  }, [open, shown, view]);
  if (!kept) return null;
  const { screen, side } = over ?? kept;
  const { place, motion } = SIDES[side];
  const entering = "animate-in duration-(--duration-base) ease-out";
  const leaving = "animate-out fill-mode-forwards duration-(--duration-fast) ease-in";
  return (
    <div ref={layer} className="absolute inset-0 overflow-clip">
      <button
        type="button"
        aria-label={t("closeOver", { title: screen.title })}
        onClick={onClose}
        className={cn(
          "absolute inset-0 cursor-default bg-overlay outline-none fade-in-0 fade-out-0 focus-visible:focus-ring focus-visible:ring-ring focus-visible:ring-inset",
          open ? entering : leaving,
        )}
      />
      <div
        role="dialog"
        aria-modal
        aria-label={screen.title}
        className={cn("absolute overflow-clip", place, motion, open ? shown && entering : leaving)}
        style={{
          ...(side === "bottom" ? {} : { width: screen.w }),
          ...(side === "center" || side === "bottom"
            ? { height: Math.min(screen.h, screen.frameH) }
            : {}),
        }}
      >
        <PlayFrame
          key={screen.id}
          screen={screen}
          state={state}
          title={titleOf(screen)}
          run={run}
          onOpen={open ? onOpen : undefined}
          onClose={open ? onClose : undefined}
          onShown={() => setReady(screen.id)}
          className={cn("size-full", open && !shown && "invisible")}
        />
      </div>
    </div>
  );
}
