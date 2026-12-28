"use client";

import { useBoards, useCreateBoard } from "@app/data/modules/boards/hooks";
import type { BoardCardDTO } from "@app/types/modules/boards/dto";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, SearchX } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  createContext,
  type ReactNode,
  use,
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
} from "react";
import { z } from "zod";
import { AheadLink } from "@/components/ahead-link";
import { Ambience } from "@/components/ambience";
import { Form, FormSubmit, useAppForm } from "@/components/form";
import { FormField } from "@/components/form-field";
import { HomeSearch } from "@/components/home-search";
import { Logo } from "@/components/logo";
import { NothingToShow, QueryState } from "@/components/query-state";
import { ResponsiveDialog } from "@/components/responsive-dialog";
import { BoardCardsSkeleton } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useOutcome } from "@/hooks/use-outcome";
import { useRelativeTime } from "@/hooks/use-relative-time";
import { useRouter } from "@/i18n/navigation";
import { useValidationMessages } from "@/lib/validation";
import { levelAt, WORN } from "../zone-tint";
import { BoardCardMenu } from "./board-card-menu";
import { BoardCover } from "./board-cover";
import { holds } from "./holds";

interface ScopeProps {
  projectId: string;
  /** `edit` on the project: "New board" is offered (PRJ-04, PRJ-06). */
  canCreate: boolean;
  children: ReactNode;
}

/** What the grid, its search and its creation share, wherever the page lays each. */
interface Scope {
  projectId: string;
  canCreate: boolean;
  /** The search, as it is being typed. */
  term: string;
  setTerm: (term: string) => void;
  adding: boolean;
  setAdding: (adding: boolean) => void;
  opening: boolean;
  setOpening: (opening: boolean) => void;
  boards: ReturnType<typeof useBoards>;
  /** A project with no board shows its first step alone: nothing to search, nothing to add beside it. */
  none: boolean;
}

const ScopeContext = createContext<Scope | null>(null);

function useScope(): Scope {
  const scope = use(ScopeContext);
  if (!scope) throw new Error("A project's boards are read inside ProjectBoardsScope");
  return scope;
}

/**
 * A project's boards (`HOME · Project · Main`), in three parts the page lays where it wants: the
 * search (`BoardsSearch`) and "New board" (`NewBoardButton`) in the project's header, the
 * grid (`ProjectBoards`) under it. This holds what they share: the search, kept in `?q=` (PRJ-05),
 * and the board being added.
 */
export function ProjectBoardsScope({ projectId, canCreate, children }: ScopeProps) {
  const current = useSearchParams().get("q") ?? "";
  const [term, setTerm] = useState(current);
  const settled = useDebouncedValue(term.trim());
  const [adding, setAdding] = useState(false);
  // The first board's form stays on screen while its board is made and opens: the list, read again
  // with it, would take the form away mid-submit, and its navigation with it.
  const [opening, setOpening] = useState(false);
  const boards = useBoards(projectId, "");

  // The list is whole already: a search asks nothing of the server, and shows as it is typed. The
  // address follows once the typing settles, in place; changed elsewhere, it comes back to the box.
  const searchFor = useEffectEvent((next: string) => {
    if (next === current) return;
    const address = new URL(window.location.href);
    if (next) address.searchParams.set("q", next);
    else address.searchParams.delete("q");
    window.history.replaceState(null, "", address);
  });
  useEffect(() => searchFor(settled), [settled]);
  const follow = useEffectEvent((next: string) => {
    if (next !== settled) setTerm(next);
  });
  useEffect(() => follow(current), [current]);

  // A project with no board shows its first step alone: nothing to search, and the field that
  // makes the board is the empty state's own.
  const none = boards.data?.length === 0 || opening;
  const scope = useMemo(
    () => ({
      projectId,
      canCreate,
      term,
      setTerm,
      adding,
      setAdding,
      opening,
      setOpening,
      boards,
      none,
    }),
    [projectId, canCreate, term, adding, opening, boards, none],
  );
  return (
    <ScopeContext value={scope}>
      <Ambience pictures={lightOf(boards.data ?? [])} />
      {children}
    </ScopeContext>
  );
}

/** The boards' search, for the project's header (PRJ-05). */
export function BoardsSearch() {
  const t = useTranslations("boards.grid");
  const { none, term, setTerm } = useScope();
  if (none) return null;
  return <HomeSearch label={t("search")} value={term} onSearch={setTerm} />;
}

/** "New board", the page's first action, for the project's header (PRJ-04). */
export function NewBoardButton() {
  const t = useTranslations("boards.grid");
  const { none, canCreate, adding, setAdding } = useScope();
  if (none || !canCreate) return null;
  return (
    <Button aria-expanded={adding} onClick={() => setAdding(true)}>
      <Plus aria-hidden />
      {t("newBoard")}
    </Button>
  );
}

/**
 * The grid: "New board" in its dialog, a name and Enter (PRJ-04), and a card per board with its
 * preview, its name and its figures (PRJ-08). A project with no board offers the same field as its
 * empty state.
 */
export function ProjectBoards() {
  const t = useTranslations("boards.grid");
  const { projectId, canCreate, term, adding, setAdding, opening, setOpening, boards } = useScope();
  const words = term.trim();
  return (
    <section aria-label={t("label")} className="flex flex-col gap-(--spacing-stack)">
      <ResponsiveDialog open={canCreate && adding} onOpenChange={setAdding} title={t("newBoard")}>
        <NewBoardForm projectId={projectId} stacked />
      </ResponsiveDialog>
      <QueryState query={boards} skeleton={<BoardCardsSkeleton />} error={t("loadError")}>
        {(list) => {
          const found = list.filter((board) => holds(words, board.name));
          return found.length > 0 && !opening ? (
            <ul className="board-grid">
              {found.map((board) => (
                // The card and its menu, one group: either under the pointer wakes both.
                <li key={board.id} className="group relative">
                  <BoardCard board={board} />
                  <BoardCardMenu board={board} projectId={projectId} canCreate={canCreate} />
                </li>
              ))}
            </ul>
          ) : words && list.length > 0 ? (
            <NothingToShow
              icon={SearchX}
              title={t("noneFoundTitle")}
              description={t("noneFound", { q: words })}
            />
          ) : canCreate ? (
            // The kit's empty state with a heading for its title: the project's first step, under
            // the product's mark in its colours, with no tile behind it.
            <Empty className="min-h-96">
              <EmptyHeader>
                <EmptyMedia aria-hidden>
                  <Logo name={false} markClassName="size-14" />
                </EmptyMedia>
                <EmptyTitle>
                  <h2>{t("emptyTitle")}</h2>
                </EmptyTitle>
                <EmptyDescription>{t("emptyDescription")}</EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <NewBoardForm projectId={projectId} onOpening={setOpening} />
              </EmptyContent>
            </Empty>
          ) : (
            <Empty className="min-h-96">
              <EmptyHeader>
                <EmptyMedia aria-hidden>
                  <Logo name={false} markClassName="size-14" />
                </EmptyMedia>
                <EmptyTitle>
                  <h2>{t("emptyTitle")}</h2>
                </EmptyTitle>
                <EmptyDescription>{t("emptyWaiting")}</EmptyDescription>
              </EmptyHeader>
            </Empty>
          );
        }}
      </QueryState>
    </section>
  );
}

/**
 * A name, Enter: the board is made and opens on its first page (PRJ-04, BRD-01). In a dialog of
 * its own from "New board", as a project is made; in the page where a project has no board.
 */
function NewBoardForm({
  projectId,
  stacked = false,
  onOpening,
}: {
  projectId: string;
  /** In its dialog: the field over its button, as the project's own. */
  stacked?: boolean;
  /** Told when a board starts being made, and when that failed. */
  onOpening?: (opening: boolean) => void;
}) {
  const t = useTranslations("boards.grid");
  const v = useValidationMessages();
  const router = useRouter();
  const create = useCreateBoard();
  const say = useOutcome("boards.errors");
  const schema = z.object({
    name: z
      .string()
      .trim()
      .min(BOARD_LIMITS.nameMin, v.tooShort(BOARD_LIMITS.nameMin))
      .max(BOARD_LIMITS.name, v.tooLong(BOARD_LIMITS.name)),
  });
  const form = useAppForm<{ name: string }>({
    resolver: zodResolver(schema),
    defaultValues: { name: "" },
  });

  // Opened by "New board": the field is what the person asked for.
  const opened = useEffectEvent(() => {
    if (stacked) form.setFocus("name");
  });
  useEffect(() => opened(), []);

  async function onSubmit({ name }: { name: string }) {
    onOpening?.(true);
    const made = await say(create.mutateAsync({ projectId, input: { name } }), {
      done: t("created", { name: name.trim() }),
      form,
    });
    if (!made) {
      onOpening?.(false);
      return;
    }
    router.push({ pathname: "/boards/[boardId]", params: { boardId: made.value.id } });
  }

  return (
    <Form
      form={form}
      onSubmit={onSubmit}
      className={
        stacked
          ? "flex flex-col gap-(--spacing-form)"
          : "flex w-full items-end gap-(--spacing-field) text-start"
      }
    >
      <FormField control={form.control} name="name" label={t("nameLabel")} className="flex-1">
        {(field, props) => (
          <Input {...field} {...props} autoComplete="off" placeholder={t("namePlaceholder")} />
        )}
      </FormField>
      <FormSubmit className="self-end">{t("create")}</FormSubmit>
    </Form>
  );
}

/**
 * A board: its last screens, its name, and on one line how many it holds and its last change (PRJ-08);
 * `project` names its project where a list mixes them (BRD-49).
 */
export function BoardCard({ board, project }: { board: BoardCardDTO; project?: string }) {
  const t = useTranslations("boards.grid");
  const relative = useRelativeTime();
  const { screens } = board.figures;
  const said = [
    project,
    screens > 0 && t("screens", { count: screens }),
    relative.ago(board.lastChangedAt),
  ].filter(Boolean);
  return (
    <AheadLink
      href={{ pathname: "/boards/[boardId]", params: { boardId: board.id } }}
      className="board-card focus-visible:focus-ring focus-visible:ring-ring"
    >
      {board.covers && board.covers.length > 0 ? (
        <BoardCover covers={board.covers} name={t("preview", { name: board.name })} />
      ) : (
        <BoardPreview
          preview={board.preview}
          previewUrl={board.previewUrl}
          name={board.name}
          screens={screens}
        />
      )}
      <span className="board-line">
        <span className="truncate type-heading">{board.name}</span>
        <span className="truncate type-body text-muted-foreground">{said.join(" · ")}</span>
      </span>
    </AheadLink>
  );
}

/** The pictures a page of boards takes its light from: each board's first screen. */
export const lightOf = (boards: readonly BoardCardDTO[]) =>
  boards.flatMap(({ covers }) => covers?.slice(0, 1).map(({ url }) => url) ?? []);

/** What a zone or a section is filled with, as the board paints it. */
function frameFill(kind: keyof typeof WORN, depth: number, own: string | null): string {
  const level = `var(${levelAt(depth)})`;
  return own ? `color-mix(in srgb, ${own} ${WORN[kind] * 100}%, ${level})` : level;
}

/** The tallest a preview shows of a board, for its width: a little over the card's own shape. */
const PREVIEW_RATIO = 0.6;

/**
 * The board's look (PRJ-08): the image `screens` draws of its first page, its screens' images and
 * names in place; until it is drawn, a word when it holds screens, else its zones, sections and
 * objects as they lie, centred and scaled to the card, in the board's own greys by level, a colour
 * a person gave worn over them. A page with nothing on it is an empty card.
 */
function BoardPreview({
  preview,
  previewUrl,
  name,
  screens,
}: {
  preview: BoardCardDTO["preview"];
  previewUrl: string | null;
  name: string;
  screens: number;
}) {
  const t = useTranslations("boards.grid");
  // Its zones without the screens they hold would pass for a board nobody filled.
  const awaited = screens > 0;
  const empty = !awaited && (preview.nodes.length === 0 || preview.w <= 0 || preview.h <= 0);
  if (previewUrl)
    return (
      // Its edge drawn over the picture: a white board on the white page is still a card.
      <span className="board-cover">
        {/* The board's top, filling the card: a tall board seen whole would be a thin strip. */}
        {/* biome-ignore lint/performance/noImgElement: a short-lived signed address of `screens`, which an optimiser would cache past its life. */}
        <img
          src={previewUrl}
          alt={t("preview", { name })}
          loading="lazy"
          decoding="async"
          // A picture that comes after its card fades in rather than appearing at once; one already
          // in (the grid waited for it, or the cache had it) shows as it is.
          ref={(picture) => {
            if (picture?.complete && picture.naturalWidth > 0) picture.dataset.drawn = "";
          }}
          onLoad={(event) => {
            event.currentTarget.dataset.drawn = "";
          }}
          className="size-full object-cover object-top opacity-0 transition-[opacity,scale] duration-(--duration-nav) ease-(--ease-out) group-hover:scale-105 data-drawn:opacity-100 motion-reduce:group-hover:scale-100"
        />
      </span>
    );
  // A margin of a twentieth around the content, so its edges never touch the card's.
  const pad = Math.max(preview.w, preview.h) / 20;
  // A board far taller than the card shows its top, as wide as the card: whole, it would be a strip.
  const shown = Math.min(preview.h + 2 * pad, (preview.w + 2 * pad) * PREVIEW_RATIO);
  const ordered = preview.nodes.toSorted((a, b) => a.depth - b.depth);
  const radius = Math.max(preview.w, preview.h) / 80;
  return (
    <span
      role="img"
      aria-label={empty ? t("previewEmpty", { name }) : t("preview", { name })}
      className="board-cover board-cover-said"
    >
      {empty || awaited ? (
        <span className="type-label text-muted-foreground">
          {t(empty ? "nothingYet" : "noPreviewYet")}
        </span>
      ) : (
        <svg
          aria-hidden
          viewBox={`${-pad} ${-pad} ${preview.w + 2 * pad} ${shown}`}
          preserveAspectRatio="xMidYMid meet"
          className="size-full"
        >
          {ordered.map((node) =>
            node.kind === "zone" || node.kind === "section" ? (
              <rect
                key={node.id}
                x={node.x}
                y={node.y}
                width={node.w}
                height={node.h}
                rx={node.kind === "zone" ? radius * 1.4 : radius}
                fill={frameFill(node.kind, node.depth, node.color)}
              />
            ) : (
              <rect
                key={node.id}
                x={node.x}
                y={node.y}
                width={node.w}
                height={node.h}
                rx={radius / 2}
                className="fill-muted-foreground"
                fillOpacity={0.35}
              />
            ),
          )}
        </svg>
      )}
    </span>
  );
}
