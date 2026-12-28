"use client";

import {
  useAddComment,
  useCreateThread,
  useResolveThread,
  useThreads,
} from "@app/data/modules/comments/hooks";
import { useMe } from "@app/data/modules/users/hooks";
import type { ThreadDTO } from "@app/types/modules/comments/dto";
import { COMMENT_LIMITS } from "@app/types/modules/comments/limits";
import { ArrowUp, Check } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Hint } from "@/components/ui/tooltip";
import { useOutcome } from "@/hooks/use-outcome";
import { useRelativeTime } from "@/hooks/use-relative-time";
import { getInitials, hashColor } from "@/lib/format";
import { cn } from "@/lib/utils";
import { About, authorOf, Remark, Write } from "./remarks";

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The player this layer lies over, as the page hands it (`boards`' `PlaySurface`, by its shape). */
export interface PlayedSurface {
  boardId: string;
  screen: { id: string; title: string };
  room: { w: number; h: number };
  frame: Box;
  /** Where the page stands in its window: its scroll, its width and its whole height. */
  page: Box;
  asOf: string | null;
  doneIn: (thread: {
    createdAt: string;
    resolvedAt: string | null;
  }) => { name: string; isNamed: boolean } | null;
  scrollBy: (dx: number, dy: number) => void;
  onClose: () => void;
}

/** The narrowest a bubble is read at beside the device, the widest, and what is left around it. */
const LEAST_W = 220;
const MOST_W = 320;
const APART = 40;
const BETWEEN = 12;
/** Where a bubble's link meets it, from its top. */
const JOINT = 32;
/** The last remarks resolved that are still shown on the screen of now. */
const RESOLVED = 3;

/** What was said on the screen by then, and not resolved yet. */
export const openThen = (threads: readonly ThreadDTO[], asOf: string): ThreadDTO[] => {
  const at = Date.parse(asOf);
  return threads.filter(
    ({ createdAt, resolvedAt }) =>
      Date.parse(createdAt) <= at && (resolvedAt === null || Date.parse(resolvedAt) > at),
  );
};

/** What a bubble is about, and where on the page: a thread, or the remark being written. */
type Said = { id: string; x: number; y: number; thread: ThreadDTO | null };

/**
 * The remarks on the screen played (CMT-16): each a point on its page and a bubble beside the device,
 * linked to it, or under it where the sides have no room. A press on the page writes one there. In a
 * version of before, those left by then, to be read alone.
 */
export function PlayComments({ surface }: { surface: PlayedSurface }) {
  const { boardId, screen, room, frame, page, asOf } = surface;
  const t = useTranslations("comments.play");
  const open = useThreads(boardId, "open").data ?? [];
  const resolved = useThreads(boardId, "resolved").data ?? [];
  const [active, setActive] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ screenId: string; x: number; y: number } | null>(null);
  const [heights, setHeights] = useState<Readonly<Record<string, number>>>({});
  const mine = useMe().data;

  const onScreen = (threads: readonly ThreadDTO[]) =>
    threads.filter((thread) => thread.screen.id === screen.id);
  const threads = asOf
    ? openThen(onScreen([...open, ...resolved]), asOf)
    : [
        ...onScreen(open),
        ...onScreen(resolved)
          .sort((a, b) => Date.parse(b.resolvedAt ?? "") - Date.parse(a.resolvedAt ?? ""))
          .slice(0, RESOLVED),
      ];
  const writing = draft?.screenId === screen.id && !asOf ? draft : null;
  const scale = frame.w / page.w;
  const all: Said[] = threads.map((thread) => ({
    id: thread.id,
    x: thread.x,
    y: thread.y,
    thread,
  }));
  if (writing) all.push({ id: "draft", x: writing.x, y: writing.y, thread: null });
  const placed = all
    .map((said) => ({
      said,
      x: frame.x + (said.x * page.w - page.x) * scale,
      y: frame.y + (said.y * page.h - page.y) * scale,
    }))
    .sort((a, b) => a.y - b.y);
  const isSeen = ({ y }: { y: number }) => y >= frame.y - 1 && y <= frame.y + frame.h + 1;
  const seen = placed.filter(isSeen);
  const [above, below] = [
    placed.filter(({ y }) => y < frame.y - 1),
    placed.filter(({ y }) => y > frame.y + frame.h + 1),
  ];

  // The bubbles stand beside the device where a side has the room, by the side their point is on.
  const sides = {
    left: Math.min(MOST_W, frame.x - 2 * APART),
    right: Math.min(MOST_W, room.w - frame.x - frame.w - 2 * APART),
  };
  const middle = frame.x + frame.w / 2;
  const sideOf = (x: number): "left" | "right" | null => {
    const near = x < middle ? "left" : "right";
    const far = near === "left" ? "right" : "left";
    return sides[near] >= LEAST_W ? near : sides[far] >= LEAST_W ? far : null;
  };
  const isBeside = sideOf(middle) !== null;
  const bubbles = isBeside
    ? (["left", "right"] as const).flatMap((side) => {
        const w = sides[side];
        const x = side === "left" ? frame.x - APART - w : frame.x + frame.w + APART;
        let next = 8;
        const column = seen
          .filter((one) => sideOf(one.x) === side)
          .map((one) => {
            const y = Math.max(next, one.y - JOINT);
            next = y + (heights[one.said.id] ?? 104) + BETWEEN;
            return { ...one, box: { x, y, w }, side };
          });
        // Past the foot, they are taken up, the last first.
        let foot = room.h - 8;
        for (const one of column.toReversed()) {
          const h = heights[one.said.id] ?? 104;
          one.box.y = Math.max(8, Math.min(one.box.y, foot - h));
          foot = one.box.y - BETWEEN;
        }
        return column;
      })
    : seen
        .filter(({ said }) => said.id === (writing ? "draft" : active))
        .map((one) => {
          const w = Math.min(MOST_W, room.w - 24);
          const h = heights[one.said.id] ?? 160;
          const under = one.y + 24;
          return {
            ...one,
            side: null,
            box: {
              x: Math.max(12, Math.min(one.x - w / 2, room.w - 12 - w)),
              y: Math.max(8, under + h > room.h ? one.y - 24 - h : under),
              w,
            },
          };
        });

  const pressed = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    if (writing) setDraft(null);
    else if (active) setActive(null);
    else surface.onClose();
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => pressed(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const colourOf = ({ thread }: Said) =>
    hashColor(thread ? (thread.comments[0]?.author.id ?? thread.id) : (mine?.id ?? ""));
  const away = (which: typeof placed, label: "above" | "below") => {
    const [first] = label === "above" ? which.toReversed() : which;
    if (!first) return null;
    return (
      <Button
        variant="ghost"
        size="sm"
        className="pointer-events-auto absolute -translate-x-1/2 rounded-full board-surface"
        style={{
          left: middle,
          ...(label === "above"
            ? { top: frame.y + 12 }
            : { bottom: room.h - frame.y - frame.h + 12 }),
        }}
        onClick={() => surface.scrollBy(0, (first.y - frame.y - frame.h / 2) / scale)}
      >
        {t(label, { count: which.length })}
      </Button>
    );
  };
  return (
    <>
      {asOf ? null : (
        <button
          type="button"
          aria-label={t("place", { screen: screen.title })}
          className="pointer-events-auto absolute cursor-crosshair rounded-surface outline-none focus-visible:focus-ring focus-visible:ring-ring"
          style={{ left: frame.x, top: frame.y, width: frame.w, height: frame.h }}
          onWheel={(event) => surface.scrollBy(event.deltaX, event.deltaY)}
          onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            // By the keyboard, in the middle of what shows.
            const at = event.detail === 0 ? { x: box.width / 2, y: box.height / 2 } : null;
            const x = at?.x ?? event.clientX - box.x;
            const y = at?.y ?? event.clientY - box.y;
            const share = (value: number) => Math.min(1, Math.max(0, value));
            setActive(null);
            setDraft({
              screenId: screen.id,
              x: share((page.x + x / scale) / page.w),
              y: share((page.y + y / scale) / page.h),
            });
          }}
        />
      )}
      <svg aria-hidden className="absolute inset-0 size-full">
        {bubbles.map(({ said, x, y, box, side }) => {
          if (!side) return null;
          const end = { x: side === "left" ? box.x + box.w : box.x, y: box.y + JOINT };
          const bend = (x + end.x) / 2;
          return (
            <path
              key={said.id}
              d={`M${x} ${y}C${bend} ${y} ${bend} ${end.y} ${end.x} ${end.y}`}
              fill="none"
              strokeWidth={2}
              style={{ stroke: colourOf(said) }}
              opacity={said.thread?.resolvedAt && !asOf ? 0.4 : 1}
            />
          );
        })}
      </svg>
      {seen.map(({ said, x, y }) => {
        const at = { left: x, top: y };
        const shape =
          "absolute -translate-1/2 rounded-full bg-card p-1 shadow-raised dark:bg-popover";
        return said.thread ? (
          <button
            key={said.id}
            type="button"
            aria-expanded={active === said.id}
            aria-label={t("read", { author: authorOf(said.thread.comments[0], t("gone")) })}
            className={cn(
              shape,
              "touch-target pointer-events-auto outline-none transition-transform hover:scale-110 focus-visible:focus-ring focus-visible:ring-ring",
            )}
            style={at}
            onClick={() => {
              setDraft(null);
              setActive(active === said.id ? null : said.id);
            }}
          >
            <Dot colour={colourOf(said)} />
          </button>
        ) : (
          <span key={said.id} aria-hidden className={shape} style={at}>
            <Dot colour={colourOf(said)} />
          </span>
        );
      })}
      {bubbles.map(({ said, box }) => (
        <Bubble
          key={said.id}
          box={box}
          onHeight={(h) =>
            setHeights((now) => (now[said.id] === h ? now : { ...now, [said.id]: h }))
          }
        >
          {said.thread ? (
            <Thread
              thread={said.thread}
              isOpen={active === said.id}
              done={said.thread.resolvedAt && !asOf ? { in: surface.doneIn(said.thread) } : null}
              readOnly={asOf !== null}
              onOpen={(on) => {
                setDraft(null);
                setActive(on ? said.id : null);
              }}
            />
          ) : writing ? (
            <Draft
              name={mine?.name ?? ""}
              colour={colourOf(said)}
              screen={screen}
              at={writing}
              onDone={() => setDraft(null)}
            />
          ) : null}
        </Bubble>
      ))}
      {away(above, "above")}
      {away(below, "below")}
      {!asOf && all.length === 0 ? (
        <output
          className="absolute -translate-x-1/2 rounded-full board-surface px-4 py-2 type-caption text-muted-foreground"
          style={{ left: middle, bottom: room.h - frame.y - frame.h + 12 }}
        >
          {t("hint")}
        </output>
      ) : null}
    </>
  );
}

const Dot = ({ colour }: { colour: string }) => (
  <span className="block size-4 rounded-full" style={{ backgroundColor: colour }} />
);

/** A card at its place, which says how tall it is so the next one stands clear of it. */
function Bubble({
  box,
  onHeight,
  children,
}: {
  box: { x: number; y: number; w: number };
  onHeight: (height: number) => void;
  children: ReactNode;
}) {
  const card = useRef<HTMLDivElement>(null);
  const told = useEffectEvent(onHeight);
  useLayoutEffect(() => {
    const element = card.current;
    if (!element) return;
    const measure = () => told(element.offsetHeight);
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(element);
    return () => seen.disconnect();
  }, []);
  return (
    <div
      ref={card}
      className="pointer-events-auto absolute flex flex-col items-start gap-2 duration-(--duration-base) ease-out animate-in fade-in-0 zoom-in-95"
      style={{ left: box.x, top: box.y, width: box.w }}
    >
      {children}
    </div>
  );
}

const CARD = "w-full rounded-surface board-surface p-4";

function Author({
  name,
  colour,
  children,
}: {
  name: string;
  colour: string;
  children?: ReactNode;
}) {
  return (
    <span className="flex min-w-0 items-center gap-2 type-body text-muted-foreground">
      <span
        aria-hidden
        className="grid size-6 shrink-0 place-items-center rounded-full type-caption"
        style={{ backgroundColor: colour, color: "var(--color-avatar-foreground)" }}
      >
        {getInitials(name).slice(0, 1)}
      </span>
      <span className="min-w-0 truncate">
        {name}
        {children}
      </span>
    </span>
  );
}

/** A thread's first words; pressed, all of it, answered and resolved there. */
function Thread({
  thread,
  isOpen,
  done,
  readOnly,
  onOpen,
}: {
  thread: ThreadDTO;
  isOpen: boolean;
  /** Resolved, and in which version, where the history says so. */
  done: { in: ReturnType<PlayedSurface["doneIn"]> } | null;
  readOnly: boolean;
  onOpen: (on: boolean) => void;
}) {
  const t = useTranslations("comments.play");
  const board = useTranslations("comments.board");
  const { ago } = useRelativeTime();
  const reply = useAddComment();
  const resolve = useResolveThread();
  const say = useOutcome("comments.errors");
  const [first] = thread.comments;
  const name = authorOf(first, t("gone"));
  return (
    <>
      {isOpen ? (
        <section
          aria-label={board("threadOn", { screen: thread.screen.title })}
          className={cn("quiet-fields flex flex-col gap-4", CARD)}
        >
          <About element={thread.element} />
          <ul className="flex max-h-64 flex-col gap-4 overflow-y-auto overscroll-contain">
            {thread.comments.map((comment) => (
              <Remark key={comment.id} comment={comment} />
            ))}
          </ul>
          {readOnly || done ? null : (
            <>
              <Write
                label={board("replyField")}
                placeholder={board("replyPlaceholder")}
                submit={board("reply")}
                pending={reply.isPending}
                onSend={async (body) =>
                  (await say(reply.mutateAsync({ threadId: thread.id, body }))) !== null
                }
              />
              <Button
                variant="secondary"
                size="sm"
                className="self-start rounded-full"
                pending={resolve.isPending}
                onClick={async () => {
                  if (await say(resolve.mutateAsync({ threadId: thread.id, resolved: true })))
                    onOpen(false);
                }}
              >
                <Check aria-hidden />
                {board("resolve")}
              </Button>
            </>
          )}
        </section>
      ) : (
        <button
          type="button"
          onClick={() => onOpen(true)}
          className={cn(
            "flex flex-col gap-2 text-start outline-none focus-visible:focus-ring focus-visible:ring-ring",
            CARD,
          )}
        >
          <span className="line-clamp-3 type-heading">{first?.body}</span>
          <Author name={name} colour={hashColor(first?.author.id ?? thread.id)}>
            , <time dateTime={thread.createdAt}>{ago(thread.createdAt)}</time>
          </Author>
        </button>
      )}
      {done ? (
        <p className="flex max-w-full items-center gap-2 rounded-full bg-primary px-4 py-2 type-body-strong text-primary-foreground">
          <Check aria-hidden className="size-4 shrink-0" />
          <span className="min-w-0 truncate">
            {done.in
              ? t(done.in.isNamed ? "doneIn" : "doneWith", { version: done.in.name })
              : t("done")}
          </span>
        </p>
      ) : null}
    </>
  );
}

/** A remark being written where the page was pressed, sent by its button or by ⌘↵. */
function Draft({
  name,
  colour,
  screen,
  at,
  onDone,
}: {
  name: string;
  colour: string;
  screen: { id: string; title: string };
  at: { x: number; y: number };
  onDone: () => void;
}) {
  const t = useTranslations("comments.board");
  const create = useCreateThread();
  const say = useOutcome("comments.errors");
  const [body, setBody] = useState("");
  const send = async () => {
    const text = body.trim();
    if (text.length < COMMENT_LIMITS.bodyMin || create.isPending) return;
    const input = { x: at.x, y: at.y, body: text };
    if (await say(create.mutateAsync({ screenId: screen.id, input }))) onDone();
  };
  return (
    <form
      aria-label={t("newOn", { screen: screen.title })}
      className={cn("quiet-fields flex flex-col gap-3", CARD)}
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <Textarea
        aria-label={t("field")}
        placeholder={t("placeholder")}
        value={body}
        maxLength={COMMENT_LIMITS.body}
        rows={2}
        // The card is its field: nothing is drawn around the words.
        className="min-h-12 border-transparent bg-transparent p-0 not-aria-invalid:hover:border-transparent focus-visible:border-transparent focus-visible:ring-0"
        // The field a press opens is where the person writes next.
        autoFocus
        onChange={(event) => setBody(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
          event.preventDefault();
          void send();
        }}
      />
      <span className="flex items-center justify-between gap-2">
        <Author name={name} colour={colour} />
        <Hint label={t("send")}>
          <Button type="submit" size="icon" className="rounded-full" pending={create.isPending}>
            <ArrowUp aria-hidden />
          </Button>
        </Hint>
      </span>
    </form>
  );
}
