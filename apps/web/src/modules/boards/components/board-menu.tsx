"use client";

import {
  useBoards,
  useRecentBoards,
  useSearchBoards,
  useUpdateBoard,
} from "@app/data/modules/boards/hooks";
import { useProjects } from "@app/data/modules/projects/hooks";
import { useMe } from "@app/data/modules/users/hooks";
import type { BoardDTO, BoardFoundDTO, RecentBoardDTO } from "@app/types/modules/boards/dto";
import type { ProjectDTO } from "@app/types/modules/projects/dto";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ChevronRight,
  Grid3x3,
  Grip,
  LogOut,
  type LucideIcon,
  RotateCcw,
  SlidersHorizontal,
  Square,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { QueryState } from "@/components/query-state";
import { SchemePicker } from "@/components/scheme-picker";
import { SearchField } from "@/components/search-field";
import { RowsSkeleton } from "@/components/skeletons";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { ColorPicker } from "@/components/ui/color-picker";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Hint } from "@/components/ui/tooltip";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { useOutcome } from "@/hooks/use-outcome";
import { useRouter } from "@/i18n/navigation";
import { signOut } from "@/lib/auth/client";
import { unwrap } from "@/lib/auth/errors";
import { getInitials, hashColor } from "@/lib/format";
import { cn } from "@/lib/utils";
import { type BoardGround, useBoardPreferences } from "@/stores/board-preferences";
import type { BoardAct } from "./board-acts";

/** A project as the tree draws it. */
type TreeProject = Pick<ProjectDTO, "id" | "name" | "logo" | "figures">;

export interface BoardMenuProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  board: BoardDTO;
  /** The board's project, when the reader may see it. */
  project: Pick<ProjectDTO, "id" | "name"> | null;
  /** The organization a member works in, named over its boards; `null` for a guest, and while the role is not known. */
  organization: { name: string } | null;
  /** On a phone (BRD-09): the theme alone, and nothing that needs the canvas. */
  phone?: boolean;
  /** A project's logo, which `projects` draws. */
  logo: (project: Pick<ProjectDTO, "logo" | "name">) => ReactNode;
  /** Leaves the board through the editor's guard, which asks first while a save is kept. */
  leave: (go: () => void) => void;
  /** What else the reader may do of the board, done once the panel has closed. */
  acts: readonly BoardAct[];
}

/** A row of the panel: the block's fill under the pointer, a step deeper and a hair smaller pressed. */
const ROW =
  "flex min-h-(--size-input) w-full items-center gap-3 rounded-control px-3 text-start outline-none transition-[background-color,scale] duration-(--duration-fast) ease-out hover:bg-muted focus-visible:focus-ring focus-visible:ring-ring active:scale-press active:bg-accent";

/** The boards last changed that the menu names, the one open left out. */
const RECENT = 4;

/**
 * The board's menu (`BOARD · Menu · Main`), in a panel from the left: at its head the way back to the
 * app and the search, then the boards last changed and the organization's by folder, and nothing
 * else. How the board is looked at, its shortcuts and the way out stand behind one press, in the same
 * panel. Each entry that opens something closes the panel first.
 */
export function BoardMenu({
  open,
  onOpenChange,
  board,
  project,
  organization,
  phone = false,
  logo,
  leave,
  acts,
}: BoardMenuProps) {
  const t = useTranslations("boards.menu");
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [pane, setPane] = useState<"boards" | "preferences">("boards");
  const preferences = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  // The keyboard goes on from what opened the pane, or from its way back.
  const turned = useRef(false);
  useEffect(() => {
    if (!turned.current) return;
    turned.current = false;
    (pane === "preferences" ? back : preferences).current?.focus();
  }, [pane]);
  const turn = (to: typeof pane) => {
    turned.current = true;
    setPane(to);
  };
  // The board's own project, for its logo in the header: the tree's read, made once for both.
  const projects = useProjects();
  const here = project ? projects.data?.find((each) => each.id === project.id) : undefined;
  const close = () => onOpenChange(false);
  /** Closes the panel, then does `act` in the next task: what it opens finds the panel closing. */
  const then = (act: () => void) => () => {
    close();
    setTimeout(act, 0);
  };
  const go = (id: string) =>
    leave(() => router.push({ pathname: "/boards/[boardId]", params: { boardId: id } }));
  const settings = acts.find(({ id }) => id === "settings");
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(isOpen) => {
        if (!isOpen) setPane("boards");
      }}
    >
      <SheetContent side="left" className="gap-0 p-3 sm:m-3 sm:h-auto sm:rounded-window">
        {pane === "preferences" ? (
          <>
            <header className="flex min-h-(--size-target) items-center gap-2 px-1 pe-12">
              <Hint label={t("boards")}>
                <Button ref={back} variant="ghost" size="icon-sm" onClick={() => turn("boards")}>
                  <ArrowLeft aria-hidden />
                </Button>
              </Hint>
              <SheetTitle>{t("preferences")}</SheetTitle>
            </header>
            <div className="mt-3 flex min-h-0 flex-1 flex-col gap-(--spacing-stack) overflow-y-auto duration-(--duration-base) ease-out animate-in fade-in-0 slide-in-from-right-6">
              <Appearance board={board} phone={phone} />
              <nav aria-label={t("actions")} className="flex flex-col">
                {acts
                  .filter((act) => act !== settings)
                  .map((act) => (
                    <Entry key={act.id} act={act} onSelect={then(act.run)} />
                  ))}
                <SignOut leave={leave} />
              </nav>
            </div>
          </>
        ) : (
          <>
            <header className="flex min-h-(--size-target) items-center gap-2 px-1 pe-12">
              {/* The way back to the app, at the panel's head: its project, or the home. */}
              <Hint label={project ? t("back", { project: project.name }) : t("home")}>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() =>
                    leave(() =>
                      router.push(
                        project
                          ? { pathname: "/projects/[projectId]", params: { projectId: project.id } }
                          : "/dashboard",
                      ),
                    )
                  }
                >
                  <ArrowLeft aria-hidden />
                </Button>
              </Hint>
              {here ? logo(here) : null}
              <SheetTitle className="min-w-0 truncate">{board.name}</SheetTitle>
            </header>
            <SearchField
              label={t("search")}
              value={query}
              onSearch={setQuery}
              className="mx-1 mt-3 shrink-0"
            />
            <div className="no-scrollbar mt-3 flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain pb-3 scroll-blur">
              {query.trim() ? null : <Recent current={board.id} open={go} />}
              <Tree
                board={board}
                projectId={project?.id ?? null}
                query={query}
                organization={organization?.name ?? null}
                logo={logo}
                open={go}
              />
            </div>
            <footer className="flex items-center gap-1 pt-1">
              <Person leave={leave} />
              <Hint label={t("preferences")} side="top">
                <Button
                  ref={preferences}
                  variant="ghost"
                  size="icon"
                  onClick={() => turn("preferences")}
                >
                  <SlidersHorizontal aria-hidden />
                </Button>
              </Hint>
              {settings ? (
                <Hint label={settings.label} side="top">
                  <Button variant="ghost" size="icon" onClick={then(settings.run)}>
                    <settings.icon aria-hidden />
                  </Button>
                </Hint>
              ) : null}
            </footer>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

/** A screen of the board, the last written, else the board as it was last left. */
const pictureOf = ({ covers, previewUrl }: RecentBoardDTO) => covers?.[0]?.url ?? previewUrl;

/** The boards last changed (BRD-49), whatever their folder, each by its picture. */
function Recent({ current, open }: { current: string; open: (boardId: string) => void }) {
  const t = useTranslations("boards.menu");
  const headingId = useId();
  const boards = useRecentBoards();
  const shown = (boards.data ?? []).filter(({ id }) => id !== current).slice(0, RECENT);
  // Said by the folders under it, which are the same boards: nothing to wait for, nothing to retry.
  if (shown.length === 0) return null;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-1">
      <h2 id={headingId} className="px-3 type-caption text-muted-foreground">
        {t("recent")}
      </h2>
      <ul className="flex flex-col">
        {shown.map((board) => {
          const picture = pictureOf(board);
          return (
            <li key={board.id}>
              <button type="button" onClick={() => open(board.id)} className={cn(ROW, "py-1")}>
                <span
                  aria-hidden
                  className="h-9 w-14 shrink-0 overflow-hidden rounded-item bg-muted"
                >
                  {picture ? (
                    // biome-ignore lint/performance/noImgElement: a short-lived signed address, which an optimiser would cache past its life.
                    <img src={picture} alt="" decoding="async" className="size-full object-cover" />
                  ) : null}
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="truncate type-body-strong">{board.name}</span>
                  <span className="truncate type-caption text-muted-foreground">
                    {board.projectName}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Entry({ act, onSelect }: { act: BoardAct; onSelect: () => void }) {
  return (
    <button type="button" onClick={onSelect} className={ROW}>
      <act.icon aria-hidden className="size-5 shrink-0 text-muted-foreground" />
      {act.label}
      {act.keys ? (
        <kbd className="ms-auto font-sans type-caption text-muted-foreground">{act.keys}</kbd>
      ) : null}
    </button>
  );
}

/**
 * The organisation's boards by project (BRD-45): each project folds its boards, read as it is
 * first unfolded, the board open marked. Words in the field search every board of the organisation
 * the person may open, folded projects included, found by project in place of the tree.
 */
function Tree({
  board,
  projectId,
  query,
  organization,
  logo,
  open,
}: {
  board: BoardDTO;
  projectId: string | null;
  query: string;
  organization: string | null;
  logo: BoardMenuProps["logo"];
  open: (boardId: string) => void;
}) {
  const t = useTranslations("boards.menu");
  const projects = useProjects();
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(
    () => new Set(projectId ? [projectId] : []),
  );
  // One request once the typing pauses, not one a letter.
  const words = useDebouncedValue(query.trim(), 250);
  const headingId = useId();
  const toggle = (id: string) =>
    setUnfolded((was) => {
      const next = new Set(was);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-1">
      <h2 id={headingId} className="px-3 type-caption text-muted-foreground">
        {words ? (organization ? t("boardsOf", { organization }) : t("boards")) : t("folders")}
      </h2>
      <QueryState query={projects} skeleton={<RowsSkeleton rows={4} />} error={t("loadError")}>
        {(list) =>
          words ? (
            <Found
              words={words}
              projects={list}
              current={board.id}
              organization={organization}
              logo={logo}
              open={open}
            />
          ) : list.length === 0 ? (
            <p className="px-3 py-2 type-body text-muted-foreground">{t("none")}</p>
          ) : (
            <ul className="flex flex-col">
              {list.map((each: TreeProject) => (
                <li key={each.id}>
                  <button
                    type="button"
                    aria-expanded={unfolded.has(each.id)}
                    onClick={() => toggle(each.id)}
                    className={cn(ROW, "type-body-strong")}
                  >
                    <ChevronRight
                      aria-hidden
                      className={cn(
                        "size-4 shrink-0 text-muted-foreground transition-transform duration-(--duration-fast) ease-out",
                        unfolded.has(each.id) && "rotate-90",
                      )}
                    />
                    {logo(each)}
                    <span className="min-w-0 flex-1 truncate">{each.name}</span>
                    <span className="type-caption text-muted-foreground">
                      {each.figures.boards}
                    </span>
                  </button>
                  {unfolded.has(each.id) ? (
                    <ProjectBoards projectId={each.id} current={board.id} open={open} />
                  ) : null}
                </li>
              ))}
            </ul>
          )
        }
      </QueryState>
    </section>
  );
}

/** A board's row, under its project: the one open marked, another opened. */
function BoardRow({
  id,
  name,
  current,
  open,
}: {
  id: string;
  name: string;
  current: string;
  open: (boardId: string) => void;
}) {
  return (
    <li>
      <button
        type="button"
        aria-current={id === current ? "page" : undefined}
        onClick={() => (id === current ? undefined : open(id))}
        className={cn(
          ROW,
          "ps-12 aria-[current=page]:bg-selected aria-[current=page]:type-body-strong",
        )}
      >
        <span className="min-w-0 truncate">{name}</span>
      </button>
    </li>
  );
}

/**
 * What the words found (BRD-45): every board of the organisation the person may open whose name
 * holds them, under its project, the boards last found kept while the next words are asked.
 */
function Found({
  words,
  projects,
  current,
  organization,
  logo,
  open,
}: {
  words: string;
  projects: readonly TreeProject[];
  current: string;
  organization: string | null;
  logo: BoardMenuProps["logo"];
  open: (boardId: string) => void;
}) {
  const t = useTranslations("boards.menu");
  const found = useSearchBoards(words);
  return (
    <QueryState query={found} skeleton={<RowsSkeleton />} error={t("searchError")}>
      {(list) => {
        if (list.length === 0)
          return (
            <p className="px-3 py-2 type-body text-muted-foreground">
              {organization ? t("noneFoundIn", { organization }) : t("noneFound")}
            </p>
          );
        const byProject = new Map<string, BoardFoundDTO[]>();
        for (const each of list)
          byProject.set(each.projectId, [...(byProject.get(each.projectId) ?? []), each]);
        return (
          <ul className="flex flex-col">
            {[...byProject].map(([projectId, boards]) => {
              const project = projects.find((each) => each.id === projectId);
              return (
                <li key={projectId}>
                  {project ? (
                    <div className="flex min-h-(--size-input) items-center gap-3 px-3 type-body-strong">
                      {logo(project)}
                      <span className="min-w-0 flex-1 truncate">{project.name}</span>
                    </div>
                  ) : null}
                  <ul className="flex flex-col">
                    {boards.map((each) => (
                      <BoardRow
                        key={each.id}
                        id={each.id}
                        name={each.name}
                        current={current}
                        open={open}
                      />
                    ))}
                  </ul>
                </li>
              );
            })}
          </ul>
        );
      }}
    </QueryState>
  );
}

function ProjectBoards({
  projectId,
  current,
  open,
}: {
  projectId: string;
  current: string;
  open: (boardId: string) => void;
}) {
  const t = useTranslations("boards.menu");
  const boards = useBoards(projectId);
  return (
    <QueryState query={boards} line skeleton="h-10 w-full" error={t("loadError")}>
      {(list) =>
        list.length === 0 ? (
          <p className="py-2 ps-12 type-body text-muted-foreground">{t("noBoard")}</p>
        ) : (
          <ul className="flex flex-col">
            {list.map((each) => (
              <BoardRow key={each.id} id={each.id} name={each.name} current={current} open={open} />
            ))}
          </ul>
        )
      }
    </QueryState>
  );
}

/**
 * How the person looks at boards, here and on every other, kept in this browser and saved nowhere:
 * the product's theme, the canvas's ground, the others' cursors. And, for who may edit it, the
 * colour this board's pages are drawn on, which is the board's and the same for everyone (BRD-42).
 * One line each: its name, and a small control at its end.
 */
function Appearance({ board, phone }: { board: BoardDTO; phone: boolean }) {
  const t = useTranslations("boards.menu");
  const titleId = useId();
  const themeId = useId();
  const groundId = useId();
  const { ground, cursors, loops, agents, setGround, setCursors, setLoops, setAgents } =
    useBoardPreferences();
  return (
    <section aria-labelledby={titleId} className="flex flex-col">
      <h2 id={titleId} className="sr-only">
        {t("appearance")}
      </h2>
      <Line label={t("theme")} labelId={themeId}>
        <SchemePicker labelledBy={themeId} compact />
      </Line>
      {/* A phone shows no canvas: no colour, no ground and no cursors to set (BRD-09). */}
      {phone ? null : (
        <>
          {board.myAccess === "edit" ? <Background board={board} /> : null}
          <Line label={t("ground.label")} labelId={groundId}>
            <ToggleGroup
              type="single"
              variant="segment"
              className="w-fit"
              aria-labelledby={groundId}
              value={ground}
              onValueChange={(value) => value && setGround(value as BoardGround)}
            >
              {GROUNDS.map(({ value, icon: Icon }) => (
                <ToggleGroupItem
                  key={value}
                  value={value}
                  aria-label={t(`ground.${value}`)}
                  title={t(`ground.${value}`)}
                >
                  <Icon />
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </Line>
          <Setting label={t("cursors")} checked={cursors} onChange={setCursors} />
          <Setting label={t("loops")} checked={loops} onChange={setLoops} />
          <Setting label={t("agents")} checked={agents} onChange={setAgents} />
        </>
      )}
    </section>
  );
}

/** What a canvas is drawn on: nothing, dots, or the grid a drag snaps to. */
const GROUNDS = [
  { value: "plain", icon: Square },
  { value: "dots", icon: Grip },
  { value: "grid", icon: Grid3x3 },
] as const satisfies readonly { value: BoardGround; icon: LucideIcon }[];

/** A line of the appearance: what it sets, and its control at the line's end. */
function Line({
  label,
  labelId,
  children,
}: {
  label: string;
  labelId: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-(--size-input) items-center gap-3 px-3 py-1">
      <span id={labelId} className="min-w-0 flex-1">
        {label}
      </span>
      {children}
    </div>
  );
}

/** The backgrounds offered before any other: pale ones, then two dark ones. */
const BACKGROUNDS = [
  { name: "white", hex: "#ffffff" },
  { name: "grey", hex: "#f1f1ef" },
  { name: "cream", hex: "#fbf3df" },
  { name: "blue", hex: "#e8f0fe" },
  { name: "green", hex: "#e6f4ea" },
  { name: "pink", hex: "#fbe9f0" },
  { name: "slate", hex: "#1f2933" },
  { name: "night", hex: "#0d1017" },
] as const;

/** How long the last colour picked waits before it is saved: a drag across the spectrum is one save. */
const BACKGROUND_SAVE_MS = 350;

/**
 * The colour the board's pages are drawn on (BRD-42): one of a few, any other picked or typed, or
 * the theme's own, which follows light and dark. The board's, so everyone sees it, in any theme.
 * Its swatch opens the colours; the arrow beside it gives the theme's back. Shown as picked at
 * once, and saved a moment after the last pick, against the revision the board then has.
 */
function Background({ board }: { board: BoardDTO }) {
  const t = useTranslations("boards.menu.background");
  const update = useUpdateBoard();
  const say = useOutcome("boards.errors");
  const [picked, setPicked] = useState<{ color: string | null } | null>(null);
  const shown = picked ? picked.color : board.background;
  const save = useEffectEvent((color: string | null) => {
    if (color === board.background) return setPicked(null);
    void say(
      update.mutateAsync({ id: board.id, input: { background: color }, revision: board.revision }),
    ).finally(() => setPicked(null));
  });
  useEffect(() => {
    if (!picked || update.isPending) return;
    const later = setTimeout(() => save(picked.color), BACKGROUND_SAVE_MS);
    return () => clearTimeout(later);
  }, [picked, update.isPending]);
  return (
    <div className="flex flex-col gap-1 px-3 py-1">
      <div className="flex min-h-(--size-input-sm) items-center gap-1">
        <span className="min-w-0 flex-1">{t("label")}</span>
        {shown === null ? null : (
          <Hint label={t("default")} side="top">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("default")}
              onClick={() => setPicked({ color: null })}
            >
              <RotateCcw />
            </Button>
          </Hint>
        )}
      </div>
      <ColorPicker
        value={shown}
        onValueChange={(color) => setPicked({ color })}
        label={t("label")}
        swatches={BACKGROUNDS.map(({ name, hex }) => ({ hex, label: t(`names.${name}`) }))}
      />
    </div>
  );
}

function Setting({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex min-h-(--size-input) items-center gap-3 px-3">
      <label htmlFor={id} className="flex-1">
        {label}
      </label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

/** The person, at the panel's foot: their account, a press away. */
function Person({ leave }: { leave: BoardMenuProps["leave"] }) {
  const { data: me } = useMe();
  const router = useRouter();
  if (!me) return <span className="flex-1" />;
  return (
    <button
      type="button"
      onClick={() => leave(() => router.push("/settings/profile"))}
      className={cn(ROW, "min-w-0 flex-1 px-2")}
    >
      <Avatar size="sm">
        <AvatarFallback
          style={{ backgroundColor: hashColor(me.id), color: "var(--color-avatar-foreground)" }}
        >
          {getInitials(me.name)}
        </AvatarFallback>
      </Avatar>
      <span className="truncate type-body-strong">{me.name}</span>
    </button>
  );
}

function SignOut({ leave }: { leave: BoardMenuProps["leave"] }) {
  const t = useTranslations("boards.menu");
  const router = useRouter();
  const queryClient = useQueryClient();
  const say = useOutcome();
  return (
    <Entry
      act={{ id: "sign-out", label: t("signOut"), icon: LogOut, run: () => {} }}
      onSelect={() =>
        leave(async () => {
          // A failed sign-out leaves the session valid, so the board stays.
          if (!(await say(signOut(queryClient).then(unwrap)))) return;
          router.push("/");
          router.refresh();
        })
      }
    />
  );
}
