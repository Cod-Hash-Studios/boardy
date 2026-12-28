"use client";

import { useAgentLinks } from "@app/data/modules/agents/hooks";
import {
  useAddComment,
  useCreateThread,
  useHandThread,
  useResolveThread,
  useTakeBackThread,
  useThreads,
} from "@app/data/modules/comments/hooks";
import type { Access } from "@app/types/modules/access/enums";
import type { ThreadDTO } from "@app/types/modules/comments/dto";
import type { ThreadState } from "@app/types/modules/comments/inputs";
import { Bot, Check, MessagesSquare, X } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { BoardPanel } from "@/components/board-panel";
import { NothingToShow, QueryState } from "@/components/query-state";
import { EntriesSkeleton } from "@/components/skeletons";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Hint } from "@/components/ui/tooltip";
import { useOutcome } from "@/hooks/use-outcome";
import { useRelativeTime } from "@/hooks/use-relative-time";
import { Link } from "@/i18n/navigation";
import { getInitials, hashColor } from "@/lib/format";
import { cn } from "@/lib/utils";
import { About, authorOf, Remark, Write } from "./remarks";

/**
 * The board as this layer is handed it by the page (`boards`' `BoardSurface`, read by its shape):
 * the page's screens, the view each frame, the point of a screen picked, and the panel the bar opens.
 */
export interface CommentsSurface {
  boardId: string;
  projectId: string;
  pageId: string;
  access: Access;
  screens: readonly { id: string; name: string; x: number; y: number; w: number; h: number }[];
  onView: (tell: (view: { x: number; y: number; zoom: number }) => void) => () => void;
  panel: boolean;
  setPanel: (on: boolean) => void;
  setCount: (count: number) => void;
  picking: boolean;
  setPicking: (on: boolean) => void;
  picked: { screenId: string; x: number; y: number } | null;
  clearPicked: () => void;
  openPage: (pageId: string) => void;
  show: (screenId: string) => void;
  agent: {
    name: string;
    mark: ReactNode;
    isBusy: boolean;
    ask: (thread: ThreadDTO) => Promise<boolean>;
  } | null;
  onPlug?: (() => void) | undefined;
}

/** A page point, placed by the layer's view (`--vx`, `--vy`, `--vz`), which the engine tells each frame. */
const at = (x: number, y: number): CSSProperties =>
  ({
    "--px": x,
    "--py": y,
    transform:
      "translate(calc((var(--px) + var(--vx)) * var(--vz) * 1px), calc((var(--py) + var(--vy)) * var(--vz) * 1px))",
  }) as CSSProperties;

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

/**
 * A board's comments (`BOARD · Comments · Main`): a pin on each screen where a thread is open, the
 * thread under its pin, the list of them all, and the tool that pins a new one (CMT-01 to CMT-10).
 * Drawn over the canvas, which stays the board's: the pins follow its view, frame by frame.
 */
export function BoardComments({ surface }: { surface: CommentsSurface }) {
  const t = useTranslations("comments.board");
  const open = useThreads(surface.boardId, "open");
  const [active, setActive] = useState<string | null>(null);
  // A thread chosen in the list: its page opened, its screen brought into view, then its pin opened.
  const [sought, setSought] = useState<ThreadDTO | null>(null);
  const layer = useRef<HTMLDivElement>(null);
  const mayWrite = surface.access !== "view";
  const { onView, picking, setPicking, clearPicked, setCount } = surface;

  useEffect(
    () =>
      onView((view) => {
        const style = layer.current?.style;
        style?.setProperty("--vx", String(view.x));
        style?.setProperty("--vy", String(view.y));
        style?.setProperty("--vz", String(view.zoom));
      }),
    [onView],
  );

  // C takes the tool and puts it down, Escape puts it down: never while a field is being typed in.
  const pressed = useEffectEvent((event: KeyboardEvent) => {
    if (typing(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "c" || event.key === "C") setPicking(!picking);
    else if (event.key === "Escape" && picking) {
      setPicking(false);
      clearPicked();
    }
  });
  useEffect(() => {
    if (!mayWrite) return;
    const listen = (event: KeyboardEvent) => pressed(event);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, [mayWrite]);

  const screens = new Map(surface.screens.map((screen) => [screen.id, screen]));
  const here = (open.data ?? []).filter(
    (thread) => thread.screen.pageId === surface.pageId && screens.has(thread.screen.id),
  );
  const reachable =
    sought !== null && sought.screen.pageId === surface.pageId && screens.has(sought.screen.id);
  const reveal = useEffectEvent((thread: ThreadDTO) => {
    surface.show(thread.screen.id);
    setActive(thread.resolvedAt ? null : thread.id);
    setSought(null);
  });
  useEffect(() => {
    if (sought && reachable) reveal(sought);
  }, [sought, reachable]);
  const draft = surface.picked ? screens.get(surface.picked.screenId) : undefined;
  const count = open.data?.length ?? 0;

  // The bar's control counts the open threads.
  useEffect(() => setCount(count), [setCount, count]);

  return (
    <>
      <div ref={layer} className="pointer-events-none absolute inset-0 overflow-hidden">
        {here.map((thread) => {
          const screen = screens.get(thread.screen.id);
          if (!screen) return null;
          return (
            <div
              key={thread.id}
              className="absolute start-0 top-0"
              style={at(screen.x + thread.x * screen.w, screen.y + thread.y * screen.h)}
            >
              <Popover
                open={active === thread.id}
                onOpenChange={(next) => setActive(next ? thread.id : null)}
              >
                <Pin thread={thread} />
                <Thread thread={thread} surface={surface} onClose={() => setActive(null)} />
              </Popover>
            </div>
          );
        })}
        {surface.picked && draft ? (
          <div
            className="absolute start-0 top-0"
            style={at(draft.x + surface.picked.x * draft.w, draft.y + surface.picked.y * draft.h)}
          >
            <Popover
              open
              onOpenChange={(next) => {
                if (!next) clearPicked();
              }}
            >
              <PopoverTrigger className="pointer-events-auto absolute grid size-8 -translate-x-1/2 -translate-y-full place-items-center rounded-full bg-primary text-primary-foreground shadow-raised outline-none focus-visible:focus-ring focus-visible:ring-ring">
                <span aria-hidden className="type-body-strong">
                  +
                </span>
                <span className="sr-only">{t("newOn", { screen: draft.name })}</span>
              </PopoverTrigger>
              <PopoverContent
                side="right"
                align="start"
                sideOffset={8}
                className="quiet-fields w-80"
              >
                <Draft
                  screen={draft}
                  picked={surface.picked}
                  onDone={(thread) => {
                    clearPicked();
                    setPicking(false);
                    setActive(thread.id);
                  }}
                />
              </PopoverContent>
            </Popover>
          </div>
        ) : null}
      </div>
      {picking && !surface.picked ? (
        <div className="pointer-events-none absolute inset-x-3 bottom-20 flex justify-center">
          <output className="rounded-surface board-surface px-3 py-2 type-caption text-muted-foreground">
            {t("adding")}
          </output>
        </div>
      ) : null}
      {surface.panel ? (
        <Listed
          surface={surface}
          open={open}
          onClose={() => surface.setPanel(false)}
          onChoose={(thread) => {
            if (thread.screen.pageId !== surface.pageId) surface.openPage(thread.screen.pageId);
            setSought(thread);
          }}
        />
      ) : null}
    </>
  );
}

/** A thread's pin: who opened it, and whether an agent holds it or is done with it. */
function Pin({ thread }: { thread: ThreadDTO }) {
  const t = useTranslations("comments.board");
  const first = thread.comments[0];
  const name = authorOf(first, t("gone"));
  return (
    <PopoverTrigger
      className="pointer-events-auto absolute grid size-8 -translate-x-1/2 -translate-y-full place-items-center rounded-full type-caption shadow-raised outline-none transition-transform hover:scale-110 focus-visible:focus-ring focus-visible:ring-ring"
      style={{
        backgroundColor: hashColor(first?.author.id ?? thread.id),
        color: "var(--color-avatar-foreground)",
      }}
    >
      {/* Named in words, the initials for the eye alone. */}
      <span className="sr-only">{t("pin", { author: name, screen: thread.screen.title })}</span>
      <span aria-hidden>{getInitials(name)}</span>
      {thread.handedTo ? (
        <span
          aria-hidden
          className="absolute -end-1 -top-1 grid size-4 place-items-center rounded-full bg-card text-foreground dark:bg-popover"
        >
          {thread.handledAt ? <Check className="size-3" /> : <Bot className="size-3" />}
        </span>
      ) : null}
    </PopoverTrigger>
  );
}

/** CMT-02: a remark written where the screen was clicked pins a thread there. */
function Draft({
  screen,
  picked,
  onDone,
}: {
  screen: { id: string; name: string };
  picked: { x: number; y: number };
  onDone: (thread: ThreadDTO) => void;
}) {
  const t = useTranslations("comments.board");
  const create = useCreateThread();
  const say = useOutcome("comments.errors");
  return (
    <>
      <PopoverTitle className="type-body-strong">
        {t("newOn", { screen: screen.name })}
      </PopoverTitle>
      <Write
        label={t("field")}
        placeholder={t("placeholder")}
        submit={t("send")}
        pending={create.isPending}
        autoFocus
        onSend={async (body) => {
          const made = await say(
            create.mutateAsync({ screenId: screen.id, input: { x: picked.x, y: picked.y, body } }),
          );
          if (made) onDone(made.value);
          return made !== null;
        }}
      />
    </>
  );
}

/** A thread under its pin: its remarks, an answer, its agent, and its end (CMT-03 to CMT-10). */
function Thread({
  thread,
  surface,
  onClose,
}: {
  thread: ThreadDTO;
  surface: CommentsSurface;
  onClose: () => void;
}) {
  const t = useTranslations("comments.board");
  const reply = useAddComment();
  const resolve = useResolveThread();
  const say = useOutcome("comments.errors");
  const mayWrite = surface.access !== "view";
  const read = useRef<HTMLDivElement>(null);
  return (
    <PopoverContent
      ref={read}
      // Opened to be read: its first button, “Resolve”, would end it on a second ↵.
      initialFocus={read}
      side="right"
      align="start"
      sideOffset={8}
      className="quiet-fields w-80 gap-4"
    >
      <div className="flex items-start gap-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <PopoverTitle className="type-body-strong">
            {thread.screen.title}
            <span className="sr-only">{t("threadOn", { screen: thread.screen.title })}</span>
          </PopoverTitle>
          <About element={thread.element} />
        </div>
        {mayWrite ? (
          <Hint label={t("resolve")}>
            <Button
              variant="ghost"
              size="icon-sm"
              pending={resolve.isPending}
              onClick={async () => {
                if (await say(resolve.mutateAsync({ threadId: thread.id, resolved: true })))
                  onClose();
              }}
            >
              <Check aria-hidden />
            </Button>
          </Hint>
        ) : null}
        <Hint label={t("close")}>
          <Button variant="ghost" size="icon-sm" onClick={onClose}>
            <X aria-hidden />
          </Button>
        </Hint>
      </div>
      <ul className="flex flex-col gap-4">
        {thread.comments.map((comment) => (
          <Remark key={comment.id} comment={comment} />
        ))}
      </ul>
      {mayWrite ? <Handing thread={thread} surface={surface} /> : null}
      {mayWrite ? (
        <Write
          label={t("replyField")}
          placeholder={t("replyPlaceholder")}
          submit={t("reply")}
          pending={reply.isPending}
          onSend={async (body) =>
            (await say(reply.mutateAsync({ threadId: thread.id, body }))) !== null
          }
        />
      ) : null}
    </PopoverContent>
  );
}

/**
 * CMT-17: the person's own agent, ready here, does it at once. Else CMT-04, CMT-05, CMT-09: the
 * thread handed to one of their agents that reaches this board, chosen in a menu when they have
 * several; with none, where to link one. Handed, who holds it, and who may take it back.
 */
function Handing({ thread, surface }: { thread: ThreadDTO; surface: CommentsSurface }) {
  const t = useTranslations("comments.board.agent");
  const links = useAgentLinks();
  const threads = useThreads(surface.boardId, "open");
  const hand = useHandThread();
  const takeBack = useTakeBackThread();
  const say = useOutcome("comments.errors");
  const { agent } = surface;
  const isHeld = thread.handedTo !== null && thread.handledAt === null;
  // Its own words come last: nothing new is asked of it.
  const isAnswered = thread.comments.at(-1)?.author.agent != null;
  if (agent && !isAnswered && !(isHeld && agent.isBusy))
    return (
      <Button
        variant="secondary"
        size="sm"
        className="remark-agent h-9 self-start rounded-full ps-2 pe-4"
        disabled={agent.isBusy}
        onClick={async () => {
          if (await agent.ask(thread)) void threads.refetch();
        }}
      >
        {agent.mark}
        {t("fix", { agent: agent.name })}
      </Button>
    );
  if (thread.handedTo)
    return (
      <div className="flex flex-col gap-2 rounded-control bg-muted p-3">
        <p className="flex items-center gap-2 type-caption">
          <Bot aria-hidden className="size-4 shrink-0" />
          <span className="min-w-0 flex-1">
            {isHeld && agent?.isBusy
              ? t("working", { agent: agent.name })
              : t("handed", { agent: thread.handedTo.name })}
          </span>
          {thread.handedByMe || surface.access === "edit" ? (
            <Button
              variant="ghost"
              size="sm"
              pending={takeBack.isPending}
              onClick={() => void say(takeBack.mutateAsync(thread.id))}
            >
              {t("takeBack")}
            </Button>
          ) : null}
        </p>
        {thread.handledAt ? (
          <p className="type-caption text-muted-foreground">{t("done")}</p>
        ) : null}
      </div>
    );
  const own = (links.data ?? []).filter(
    (link) =>
      link.isOwn &&
      link.capabilities.includes("comment") &&
      (link.whole ||
        link.scope.some((entry) =>
          entry.kind === "board" ? entry.id === surface.boardId : entry.id === surface.projectId,
        )),
  );
  const handTo = (agentLinkId: string) =>
    void say(hand.mutateAsync({ threadId: thread.id, agentLinkId }));
  if (links.data === undefined) return null;
  if (own.length === 0 && surface.onPlug)
    return (
      <Button
        variant="secondary"
        size="sm"
        className="self-start rounded-full"
        onClick={surface.onPlug}
      >
        <Bot aria-hidden />
        {t("link")}
      </Button>
    );
  if (own.length === 0)
    return (
      <Link
        href="/settings/agents"
        className={cn(
          buttonVariants({ variant: "secondary", size: "sm" }),
          "self-start rounded-full",
        )}
      >
        <Bot aria-hidden />
        {t("link")}
      </Link>
    );
  const [only] = own;
  if (own.length === 1 && only)
    return (
      <Button
        variant="secondary"
        size="sm"
        className="self-start"
        pending={hand.isPending}
        onClick={() => handTo(only.id)}
      >
        <Bot aria-hidden />
        {t("hand")}
      </Button>
    );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="secondary"
            size="sm"
            className="self-start"
            pending={hand.isPending}
            aria-label={t("pick")}
          />
        }
      >
        <Bot aria-hidden />
        {t("hand")}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-56">
        <DropdownMenuGroup>
          {own.map((link) => (
            <DropdownMenuItem key={link.id} onSelect={() => handTo(link.id)}>
              {link.name}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** CMT-01, CMT-08: every thread of the board, the open ones or the resolved, each leading to its pin. */
function Listed({
  surface,
  open,
  onClose,
  onChoose,
}: {
  surface: CommentsSurface;
  open: ReturnType<typeof useThreads>;
  onClose: () => void;
  onChoose: (thread: ThreadDTO) => void;
}) {
  const t = useTranslations("comments.board");
  const [state, setState] = useState<ThreadState>("open");
  const resolved = useThreads(surface.boardId, "resolved", state === "resolved");
  const reopen = useResolveThread();
  const say = useOutcome("comments.errors");
  const { ago } = useRelativeTime();
  const query = state === "open" ? open : resolved;
  return (
    <BoardPanel aria-label={t("list")} className="w-80 gap-3">
      <div className="flex items-center gap-2">
        <h2 className="min-w-0 flex-1 type-heading">{t("list")}</h2>
        <Hint label={t("close")}>
          <Button variant="ghost" size="icon-sm" onClick={onClose}>
            <X aria-hidden />
          </Button>
        </Hint>
      </div>
      <Tabs
        value={state}
        onValueChange={(next) => setState(next === "resolved" ? "resolved" : "open")}
      >
        <TabsList variant="segment" aria-label={t("tabs.label")}>
          <TabsTrigger value="open">{t("tabs.open")}</TabsTrigger>
          <TabsTrigger value="resolved">{t("tabs.resolved")}</TabsTrigger>
        </TabsList>
      </Tabs>
      <QueryState query={query} skeleton={<EntriesSkeleton rows={3} />} error={t("loadError")}>
        {(threads) =>
          threads.length === 0 ? (
            <NothingToShow
              icon={MessagesSquare}
              title={t(`empty.${state}.title`)}
              description={t(`empty.${state}.description`)}
            />
          ) : (
            <ul className="-mx-2 flex flex-col gap-1">
              {threads.map((thread) => {
                const first = thread.comments[0];
                return (
                  <li
                    key={thread.id}
                    className="flex flex-col gap-2 rounded-control p-2 hover:bg-muted"
                  >
                    <button
                      type="button"
                      onClick={() => onChoose(thread)}
                      className="flex flex-col gap-1 rounded-control text-start outline-none focus-visible:focus-ring focus-visible:ring-ring"
                    >
                      <span className="flex flex-wrap items-baseline gap-x-2">
                        <span className="type-body-strong">{authorOf(first, t("gone"))}</span>
                        <span className="type-caption text-muted-foreground">
                          {thread.screen.title}
                        </span>
                      </span>
                      <About element={thread.element} />
                      <span className="line-clamp-2 type-body">{first?.body}</span>
                      <span className="flex flex-wrap items-center gap-x-2 type-caption text-muted-foreground">
                        <span>{t("replies", { count: thread.comments.length - 1 })}</span>
                        <time dateTime={thread.createdAt}>{ago(thread.createdAt)}</time>
                        {thread.handedTo ? (
                          <span className="flex items-center gap-1">
                            <Bot aria-hidden className="size-3" />
                            {thread.handedTo.name}
                          </span>
                        ) : null}
                      </span>
                    </button>
                    {thread.resolvedAt && surface.access !== "view" ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        className="self-start"
                        pending={reopen.isPending}
                        onClick={() =>
                          void say(reopen.mutateAsync({ threadId: thread.id, resolved: false }))
                        }
                      >
                        {t("reopen")}
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )
        }
      </QueryState>
    </BoardPanel>
  );
}
