"use client";

import type { PageDTO } from "@app/types/modules/boards/dto";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { BoardPanel } from "@/components/board-panel";
import { growFrom } from "@/components/grow-from";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import type { BoardControls } from "../canvas/board-controls";
import { type Point, pinOnBoard } from "./board-events";
import { aboutBoard } from "./library-about";
import { keyOf, LibraryWall, srcOf, type WallPicture } from "./library-wall";

/** How far the pointer goes before a press is a drag. */
const SLACK = 6;
/** A picture stands this high on the board (`library/pinned.ts`), and never this small in the hand. */
const [HIGH, LEAST] = [320, 90];

/** The most a picture leans as it is carried, in degrees, and how fast it does for its speed. */
const [LEAN, PER_PIXEL] = [9, 0.45];
/** Held still this long, it hangs straight again. */
const STILL_MS = 90;

interface Held {
  one: WallPicture;
  w: number;
  h: number;
  x: number;
  y: number;
  /** How it leans, by where it goes. */
  lean: number;
  /** Let go over the board, where its page's point is followed until it is drawn; or taken back. */
  end?: "let-go" | "back";
}

/**
 * The library beside a board (LIB-15, LIB-16), in the place of the left panel. A picture is dragged to
 * the board, or its button puts it in the hand until the next press there: either way it lands where
 * the pointer is. From the keyboard, it goes with the others.
 */
export function LibraryPanel({
  boardId,
  name,
  page,
  engine,
  open,
  onClose,
  onAddOwn,
  onTake,
}: {
  boardId: string;
  name: string;
  page: PageDTO;
  engine: BoardControls;
  open: boolean;
  onClose: () => void;
  onAddOwn: () => void;
  /** Told of each picture put there: it may go with a sentence too. */
  onTake?: ((one: WallPicture) => void) | undefined;
}) {
  const t = useTranslations("boards.board.library");
  const [held, setHeld] = useState<Held | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** Kept on the page once closed, so what was typed and scrolled is found again. */
  const [hasLeft, setHasLeft] = useState(false);
  if (open && hasLeft) setHasLeft(false);
  /** Ends the drag under way, as the panel leaves with the board. */
  const drop = useRef<(() => void) | null>(null);
  useEffect(() => () => drop.current?.(), []);
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (open) growFrom(panel.current, '[data-opens="library"]');
  }, [open]);

  const put = async (one: WallPicture, at: Point | null) => {
    onTake?.(one);
    setBusy(keyOf(one));
    await pinOnBoard(one, at, onTake !== undefined);
    setBusy(null);
  };

  /**
   * A picture in the hand from `start`: it follows the pointer until it is let go where the pointer
   * comes up (`isDragged`), or where it is next pressed.
   */
  const carry = (
    one: WallPicture,
    start: Point,
    { ratio, isDragged, pointerId }: { ratio: number; isDragged: boolean; pointerId?: number },
  ) => {
    drop.current?.();
    const abort = new AbortController();
    const { signal } = abort;
    const sized = () => {
      const h = Math.max(LEAST, HIGH * engine.view().zoom);
      return { w: h * ratio, h };
    };
    let taken: Held = { one, ...sized(), ...start, lean: 0 };
    setHeld(taken);
    let still: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      clearTimeout(still);
      abort.abort();
      drop.current = null;
    };
    const leave = () => {
      stop();
      const back: Held = { ...taken, end: "back" };
      setHeld(back);
      setTimeout(() => setHeld((now) => (now === back ? null : now)), 240);
    };
    drop.current = leave;
    const isMine = (event: PointerEvent) =>
      pointerId === undefined || event.pointerId === pointerId;
    const letGo = (event: PointerEvent) => {
      if (!isMine(event)) return;
      const under = document.elementFromPoint(event.clientX, event.clientY);
      const at = under?.closest("[data-board-canvas]") ? engine.pageAt(event) : null;
      if (!isDragged) {
        // The press that puts it down does nothing else to what is under it.
        event.preventDefault();
        event.stopPropagation();
        const click = new AbortController();
        const swallow = (after: Event) => after.stopPropagation();
        for (const type of ["pointerup", "mousedown", "mouseup", "click"])
          window.addEventListener(type, swallow, { capture: true, signal: click.signal });
        // Its click comes with the pointer's going up, before anything else runs.
        window.addEventListener("pointerup", () => setTimeout(() => click.abort()), {
          once: true,
          capture: true,
        });
      }
      if (!at) return leave();
      stop();
      const h = HIGH * engine.view().zoom;
      const landed: Held = {
        ...taken,
        x: event.clientX,
        y: event.clientY,
        w: h * ratio,
        h,
        lean: 0,
        end: "let-go",
      };
      setHeld(landed);
      void put(one, at).finally(() => setHeld((now) => (now === landed ? null : now)));
    };
    window.addEventListener(
      "pointermove",
      (event) => {
        if (!isMine(event)) return;
        const { clientX: x, clientY: y } = event;
        const pull = (x - taken.x) * PER_PIXEL;
        const lean = Math.max(-LEAN, Math.min(LEAN, taken.lean * 0.8 + pull * 0.6));
        taken = { ...taken, ...sized(), x, y, lean };
        setHeld(taken);
        clearTimeout(still);
        still = setTimeout(() => {
          taken = { ...taken, lean: 0 };
          setHeld(taken);
        }, STILL_MS);
      },
      { signal },
    );
    window.addEventListener(isDragged ? "pointerup" : "pointerdown", letGo, {
      signal,
      capture: !isDragged,
    });
    window.addEventListener("pointercancel", leave, { signal });
    window.addEventListener(
      "keydown",
      (event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopImmediatePropagation();
        leave();
      },
      { signal, capture: true },
    );
  };

  const ratioOf = (one: WallPicture, image?: HTMLImageElement | null) =>
    one.kind === "reference"
      ? one.card.width / one.card.height
      : (image?.naturalWidth || 1) / (image?.naturalHeight || 1);

  const grip = (one: WallPicture) => ({
    onPointerDown: (down: ReactPointerEvent<HTMLElement>) => {
      if (down.button !== 0) return;
      const button = down.currentTarget;
      const { pointerId, clientX: fromX, clientY: fromY } = down;
      const waiting = new AbortController();
      const { signal } = waiting;
      const over = () => waiting.abort();
      window.addEventListener(
        "pointermove",
        (event) => {
          if (event.pointerId !== pointerId) return;
          const { clientX: x, clientY: y } = event;
          if (Math.hypot(x - fromX, y - fromY) < SLACK) return;
          over();
          // The press that ends a drag opens nothing.
          const click = new AbortController();
          button.addEventListener("click", (event) => event.stopPropagation(), {
            capture: true,
            signal: click.signal,
          });
          window.addEventListener("pointerup", () => setTimeout(() => click.abort()), {
            once: true,
          });
          const ratio = ratioOf(one, button.querySelector("img"));
          carry(one, { x, y }, { ratio, isDragged: true, pointerId });
        },
        { signal },
      );
      window.addEventListener("pointerup", over, { signal });
      window.addEventListener("pointercancel", over, { signal });
    },
  });

  const take = (one: WallPicture, from: Point | null) => {
    // With a sentence being written, it goes with the sentence: nothing to place.
    if (!from || onTake) return void put(one, null);
    const image = document.querySelector<HTMLImageElement>(
      `[data-reference="${CSS.escape(keyOf(one))}"] img`,
    );
    carry(one, from, { ratio: ratioOf(one, image), isDragged: false });
  };

  return (
    <>
      <BoardPanel
        side="start"
        wide
        className="library"
        hidden={!open && hasLeft}
        data-leaving={open ? undefined : ""}
        inert={!open}
        onAnimationEnd={({ target, currentTarget }) => {
          if (target === currentTarget && !open) setHasLeft(true);
        }}
        aria-label={t("title")}
        ref={panel}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.defaultPrevented) return;
          event.stopPropagation();
          onClose();
          engine.focus();
        }}
      >
        <LibraryWall
          boardId={boardId}
          about={aboutBoard(name, page)}
          shown={open}
          busy={busy}
          grip={grip}
          onAddOwn={onAddOwn}
          onTake={take}
          aside={
            <Hint label={t("close")} side="bottom">
              <Button
                variant="ghost"
                size="icon"
                className="rounded-full"
                onClick={() => {
                  onClose();
                  engine.focus();
                }}
              >
                <X aria-hidden />
              </Button>
            </Hint>
          }
        />
      </BoardPanel>
      {held ? (
        <div
          aria-hidden
          className="library-held"
          data-let-go={held.end === "let-go" ? "" : undefined}
          data-back={held.end === "back" ? "" : undefined}
          style={{
            width: held.w,
            height: held.h,
            translate: `${held.x - held.w / 2}px ${held.y - held.h / 2}px`,
            rotate: `${held.lean}deg`,
            backgroundImage: `url(${JSON.stringify(srcOf(held.one))})`,
          }}
        />
      ) : null}
    </>
  );
}
