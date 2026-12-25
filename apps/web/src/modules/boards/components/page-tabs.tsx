"use client";

import { useCreatePage } from "@app/data/modules/boards/hooks";
import type { BoardDTO } from "@app/types/modules/boards/dto";
import type { ProjectDTO } from "@app/types/modules/projects/dto";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { useOutcome } from "@/hooks/use-outcome";
import { cn } from "@/lib/utils";
import type { BoardAct } from "./board-acts";
import { PageTab } from "./page-tab";

/** « Nouvelle page » (BRD-02), opened once made; `null` for who may not arrange. */
export function useNewPage(
  board: BoardDTO,
  open: (pageId: string) => void,
): (BoardAct & { isPending: boolean }) | null {
  const t = useTranslations("boards.board");
  const create = useCreatePage();
  const say = useOutcome("boards.errors");
  if (board.myAccess !== "edit") return null;
  const { id: boardId, pages } = board;
  const make = async () => {
    const input = {
      name: t("newPageName", { count: pages.length + 1 }),
      position: pages.length,
    };
    const made = await say(create.mutateAsync({ boardId, input }));
    if (made) open(made.value.id);
  };
  return {
    id: "newPage",
    label: t("newPage"),
    icon: Plus,
    isPending: create.isPending,
    run: () => void make(),
  };
}

/** The page tabs, with "Nouvelle page" for who arranges (BRD-02); the page open is in `?page=`. */
export function PageTabs({
  board,
  project,
  newPage,
  open,
}: {
  board: BoardDTO;
  project: Pick<ProjectDTO, "name"> | null;
  /** `null` for who may not arrange. */
  newPage: ReturnType<typeof useNewPage>;
  /** Opens another page, once the person agreed to discard a save kept after a failure. */
  open: (pageId: string) => void;
}) {
  const t = useTranslations("boards.board");
  return (
    <nav
      aria-label={t("pages")}
      className="flex min-h-11 min-w-0 items-center gap-1 rounded-surface board-surface ps-3 pe-2"
    >
      {/* The names leave the tabs their room, whatever the window: the menu has them too. */}
      {project ? (
        <span
          title={project.name}
          className="max-w-48 shrink-0 truncate type-body-strong max-xl:hidden"
        >
          {project.name}
        </span>
      ) : null}
      <span
        title={board.name}
        className="max-w-32 shrink-0 truncate pe-2 type-body text-muted-foreground max-lg:hidden xl:max-w-64"
      >
        {board.name}
      </span>
      <PagesRail openId={board.page.id} count={board.pages.length}>
        {board.pages.map((page) => (
          <PageTab
            key={page.id}
            page={page}
            active={page.id === board.page.id}
            canEdit={newPage !== null}
            last={board.pages.length === 1}
            onOpen={() => open(page.id)}
            onArchived={() => {
              const next = board.pages.find((one) => one.id !== page.id);
              if (next && page.id === board.page.id) open(next.id);
            }}
          />
        ))}
      </PagesRail>
      {newPage ? (
        <Hint label={newPage.label} side="bottom">
          <Button variant="ghost" size="icon-sm" pending={newPage.isPending} onClick={newPage.run}>
            <newPage.icon aria-hidden />
          </Button>
        </Hint>
      ) : null}
    </nav>
  );
}

/**
 * The page tabs on one line that scrolls sideways once they outgrow the bar (14/12/2026: twelve
 * pages wrapped the bar onto three lines). Where tabs run on past an edge, that edge blurs and fades
 * them into the bar; the page open is brought into view, and a mouse's wheel scrolls it too.
 */
function PagesRail({
  openId,
  count,
  children,
}: {
  openId: string;
  /** How many tabs it holds: one added opens, and is brought into view once laid. */
  count: number;
  children: ReactNode;
}) {
  const rail = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ start: false, end: false });
  useEffect(() => {
    const element = rail.current;
    if (!element) return;
    const tabs = element.firstElementChild;
    if (!tabs) return;
    // The tabs' own edges: under a finger, what presses the last one reaches past it.
    const measure = () => {
      const shown = element.getBoundingClientRect();
      const all = tabs.getBoundingClientRect();
      setEdges({ start: all.left < shown.left - 1, end: all.right > shown.right + 1 });
    };
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(element);
    resized.observe(tabs);
    element.addEventListener("scroll", measure, { passive: true });
    return () => {
      resized.disconnect();
      element.removeEventListener("scroll", measure);
    };
  }, []);
  useEffect(() => {
    // Read again as tabs come and go: a page just added opens before its tab is drawn, and is
    // brought into view once it is.
    if (count === 0) return;
    rail.current
      ?.querySelector(`[data-page-id="${openId}"]`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [openId, count]);
  const edge =
    "pointer-events-none absolute -inset-y-0.75 w-10 opacity-0 backdrop-blur-xs transition-opacity duration-(--duration-fast) ease-(--ease-out) data-shown:opacity-100";
  return (
    <div className="relative min-w-0">
      <div
        ref={rail}
        // The scroll padding keeps a tab brought into view clear of the blurred edges; its own
        // leaves the focus ring its room, which a scroller cuts at its edge.
        className="no-scrollbar -m-0.75 scroll-px-10 overflow-x-auto overscroll-x-contain p-0.75"
        onWheel={(event) => {
          // A trackpad scrolls sideways itself; a mouse's wheel turns, and a pinch is the canvas's.
          if (event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
          event.currentTarget.scrollLeft += event.deltaY;
        }}
      >
        <div className="flex w-max items-center gap-1">{children}</div>
      </div>
      <span
        aria-hidden
        data-shown={edges.start || undefined}
        className={cn(
          edge,
          "-start-0.75 bg-linear-to-r from-card mask-r-from-30% dark:from-popover",
        )}
      />
      <span
        aria-hidden
        data-shown={edges.end || undefined}
        className={cn(edge, "-end-0.75 bg-linear-to-l from-card mask-l-from-30% dark:from-popover")}
      />
    </div>
  );
}
