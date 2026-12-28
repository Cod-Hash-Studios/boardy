"use client";

import type {
  BoardDTO,
  BoardNodeDTO,
  PageDTO,
  ScreenPlaceDTO,
} from "@app/types/modules/boards/dto";
import { Expand, LibraryBig, Menu } from "lucide-react";
import { useTranslations } from "next-intl";
import { buttonVariants } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { Link, useRouter } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { ownPillStyle } from "../zone-tint";
import { PlaySheet } from "./play-panel";
import { ScreenWarningMark } from "./screen-warning-mark";

/**
 * A board on a phone (`BOARD · Editor · Main`, phone; the plan's `BoardPhone`): no canvas, a list
 * to read. Its bar, its page tabs scrolling sideways, then each zone with its sections, nested ones
 * indented, their screens two by two, the name above each. Nobody arranges here (BRD-09).
 * The board's canvas never loads on a phone.
 */
export function BoardPhone({
  board,
  project,
  menuOpen,
  onMenu,
  onLibrary,
}: {
  board: BoardDTO;
  project: { id: string; name: string } | null;
  /** The board's menu, whose first entry leads back to the project (BRD-35). */
  menuOpen: boolean;
  onMenu: () => void;
  /** Looked through here too, though nothing is put on a board from a phone (LIB-16). */
  onLibrary: () => void;
}) {
  const t = useTranslations("boards.board");
  const play = useTranslations("boards.play");
  const router = useRouter();
  return (
    <div className="min-h-dvh bg-backdrop">
      <div className="flex min-h-full flex-col gap-3 p-3">
        <div className="flex min-h-12 items-center gap-2 rounded-surface board-surface px-1">
          <Hint label={t("menu")} side="bottom">
            <button
              type="button"
              aria-expanded={menuOpen}
              onClick={onMenu}
              className={buttonVariants({ variant: "ghost", size: "icon" })}
            >
              <Menu aria-hidden />
            </button>
          </Hint>
          <div className="flex min-w-0 flex-1 flex-col">
            <h1 className="truncate type-body-strong">{board.name}</h1>
            <p className="truncate type-caption text-muted-foreground">
              {project
                ? t("phone.where", { project: project.name, page: board.page.name })
                : board.page.name}
            </p>
          </div>
          <Hint label={t("library.title")} side="bottom">
            <button
              type="button"
              onClick={onLibrary}
              className={buttonVariants({ variant: "ghost", size: "icon" })}
            >
              <LibraryBig aria-hidden />
            </button>
          </Hint>
          <PlaySheet
            boardId={board.id}
            pageId={board.page.id}
            selected={null}
            className={cn(buttonVariants(), "me-1 rounded-full")}
            ways={[
              {
                id: "whole",
                label: play("run"),
                icon: <Expand aria-hidden />,
                run: (screen) =>
                  router.push({
                    pathname: "/boards/[boardId]/play",
                    params: { boardId: board.id },
                    query: { page: board.page.id, screen },
                  }),
              },
            ]}
          />
        </div>
        <nav aria-label={t("pages")} className="-m-0.75 flex gap-1 overflow-x-auto p-0.75">
          {board.pages.map((page) => (
            <Link
              key={page.id}
              href={{
                pathname: "/boards/[boardId]",
                params: { boardId: board.id },
                query: { page: page.id },
              }}
              replace
              aria-current={page.id === board.page.id ? "page" : undefined}
              className={cn(
                "shrink-0 rounded-control px-3 py-2 type-body outline-none focus-visible:focus-ring focus-visible:ring-ring",
                page.id === board.page.id
                  ? "bg-card type-body-strong dark:bg-popover"
                  : "text-muted-foreground",
              )}
            >
              {page.name}
            </Link>
          ))}
        </nav>
        <BoardReading page={board.page} />
      </div>
    </div>
  );
}

/**
 * A page as a list to read: each zone with its sections, nested ones indented, their screens two by
 * two; the sections lying on the page itself among them, and the screens lying in none after. What a
 * phone shows of a board, signed in or by its public link.
 */
export function BoardReading({ page }: { page: PageDTO }) {
  const t = useTranslations("boards.board");
  const tree = arrange(page.nodes, page.screens);
  const empty = page.nodes.length === 0 && page.screens.length === 0;
  return (
    <>
      {empty ? (
        <div className="flex flex-col gap-1 rounded-surface bg-card p-5 text-center dark:bg-popover">
          <p className="type-heading">{t("emptyPage.title")}</p>
          <p className="type-body text-balance text-muted-foreground">{t("phone.emptyPage")}</p>
        </div>
      ) : null}
      {tree.zones.map((zone) =>
        zone.node.kind === "section" ? (
          <Section key={zone.node.id} section={zone} />
        ) : (
          <section key={zone.node.id} aria-label={zone.node.name} className="flex flex-col gap-3">
            <Name node={zone.node} />
            <Screens screens={zone.screens} />
            {zone.sections.map((section) => (
              <Section key={section.node.id} section={section} />
            ))}
          </section>
        ),
      )}
      {tree.loose.length > 0 ? <Screens screens={tree.loose} /> : null}
    </>
  );
}

interface Held {
  node: BoardNodeDTO;
  screens: ScreenPlaceDTO[];
  sections: Held[];
}

/** Reading order: top to bottom, then left to right, as a page is read. */
const byPlace = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  a.y - b.y || a.x - b.x;

/**
 * The page's zones and the sections lying on the page itself, each with what it holds as a tree;
 * the screens lying in none of them apart.
 */
export function arrange(
  nodes: readonly BoardNodeDTO[],
  screens: readonly ScreenPlaceDTO[],
): { zones: Held[]; loose: ScreenPlaceDTO[] } {
  const held = (node: BoardNodeDTO): Held => ({
    node,
    screens: screens.filter((s) => s.parentId === node.id).toSorted(byPlace),
    sections: nodes
      .filter((n) => n.kind === "section" && n.parentId === node.id)
      .toSorted(byPlace)
      .map(held),
  });
  const ids = new Set(nodes.map((n) => n.id));
  return {
    zones: nodes
      .filter((n) => n.kind === "zone" || (n.kind === "section" && n.parentId === null))
      .toSorted(byPlace)
      .map(held),
    loose: screens.filter((s) => s.parentId === null || !ids.has(s.parentId)).toSorted(byPlace),
  };
}

function Name({ node }: { node: Held["node"] }) {
  return (
    <span
      className="self-start rounded-control bg-foreground px-2 py-1 type-label text-background"
      style={ownPillStyle(node)}
    >
      {node.name}
    </span>
  );
}

function Section({ section }: { section: Held }) {
  const t = useTranslations("boards.board");
  const empty = section.screens.length === 0 && section.sections.length === 0;
  return (
    <section
      aria-label={section.node.name}
      className="flex flex-col gap-3 rounded-surface bg-background/60 p-3"
    >
      <Name node={section.node} />
      {empty ? (
        <p className="type-caption text-muted-foreground">{t("phone.emptySection")}</p>
      ) : null}
      <Screens screens={section.screens} />
      {section.sections.length > 0 ? (
        <div className="ms-3 flex flex-col gap-3">
          {section.sections.map((inner) => (
            <Section key={inner.node.id} section={inner} />
          ))}
        </div>
      ) : null}
    </section>
  );
}

/**
 * Two by two, the name in small grey text above each, its image from afar below at its own
 * proportions, a card while its image is drawn; loaded as it comes into view.
 */
/** Its device frame's proportions: a long page shows its top, whole in the player. */
const frameRatio = (screen: ScreenPlaceDTO) =>
  `${Math.max(1, screen.w)} / ${Math.max(1, Math.min(screen.h, screen.frameH))}`;

function Screens({ screens }: { screens: readonly ScreenPlaceDTO[] }) {
  if (screens.length === 0) return null;
  return (
    <ul className="grid grid-cols-2 gap-x-3 gap-y-4">
      {screens.map((screen) => (
        <li key={screen.id} className="flex min-w-0 flex-col gap-1">
          {/* As tall with a mark as without: two cards side by side start at the same height. */}
          <span className="flex min-h-6 min-w-0 items-center gap-1">
            <span className="truncate type-caption text-muted-foreground">{screen.title}</span>
            <ScreenWarningMark warnings={[...screen.drawnWarnings, ...screen.faults]} />
          </span>
          {screen.imageUrl ? (
            // biome-ignore lint/performance/noImgElement: a short-lived signed address of `screens`, which an optimiser would cache past its life.
            <img
              src={screen.imageUrl}
              alt=""
              loading="lazy"
              decoding="async"
              className="w-full rounded-control bg-card object-cover object-top"
              style={{ aspectRatio: frameRatio(screen) }}
            />
          ) : (
            <span
              aria-hidden
              className="w-full rounded-control bg-card"
              style={{ aspectRatio: frameRatio(screen) }}
            />
          )}
        </li>
      ))}
    </ul>
  );
}
