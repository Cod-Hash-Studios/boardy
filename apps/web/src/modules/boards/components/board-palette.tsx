"use client";

import { useSearchBoards } from "@app/data/modules/boards/hooks";
import { useProjects } from "@app/data/modules/projects/hooks";
import { useBoardOutline } from "@app/data/modules/screens/hooks";
import type { BoardDTO } from "@app/types/modules/boards/dto";
import { AppWindow, File, Frame, LayoutDashboard, Redo2, Undo2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { LiveRegion } from "@/components/live-region";
import { QueryState } from "@/components/query-state";
import {
  Command,
  CommandDialog,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import type { BoardControls } from "../canvas/board-controls";
import { isMac, shortcutOf } from "../engine/keys";
import { type ActedOn, type BoardAct, type PageSends, useActsOn } from "./board-acts";
import type { PageSteps } from "./element-steps";
import { drawnKind, drawnWords, PAGE_ICONS } from "./page-layers";
import { type PaletteEntry, type PaletteGroup, paletteGroups } from "./palette-entries";
import type { ScreenActs } from "./screen-actions";

interface PaletteProps {
  board: BoardDTO;
  engine: ActedOn & Pick<BoardControls, "focus" | "show">;
  selected: readonly string[];
  screenActs: ScreenActs;
  sends: PageSends;
  /** What the board's bars and its menu offer, in the order the palette lists them. */
  acts: readonly BoardAct[];
  steps: PageSteps;
  onStep: (chord: "undo" | "redo") => void;
  openPage: (pageId: string, screenId?: string) => void;
  openBoard: (boardId: string) => void;
}

/** What a person who only looks does of the acts on a selection. */
const LOOKING: ReadonlySet<string> = new Set(["fit", "fitSelection", "play", "comment"]);

/**
 * The board's palette (BRD-63): a word typed goes to a screen, a section, a page or another board,
 * or runs what a bar or a menu holds, its shortcut beside it.
 */
export function BoardPalette({
  open,
  opener,
  onOpenChange,
  ...board
}: PaletteProps & {
  open: boolean;
  /** What held the keyboard as it was asked for: a field takes it back, where nothing was chosen. */
  opener: Element | null;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("boards.palette");
  const { engine } = board;
  const [chosen, setChosen] = useState<{ run: () => void } | null>(null);
  const choose = (run: () => void) => {
    setChosen({ run });
    onOpenChange(false);
  };
  if (open && chosen) setChosen(null);
  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      label={t("title")}
      finalFocus={() => {
        const isKept = opener instanceof HTMLElement && opener.isConnected;
        if (!chosen && isKept && opener.matches("input, textarea, select, button, a, iframe"))
          return opener;
        engine.focus();
        // Run once the board has the keyboard: the next key pressed is for what was chosen, and what
        // it opens takes the focus last.
        chosen?.run();
        return false;
      }}
    >
      <Choices {...board} choose={choose} />
    </CommandDialog>
  );
}

function Choices({
  board,
  engine,
  selected,
  screenActs,
  sends,
  acts,
  steps,
  onStep,
  openPage,
  openBoard,
  choose,
}: PaletteProps & { choose: (run: () => void) => void }) {
  const t = useTranslations("boards.palette");
  const tb = useTranslations("boards.board");
  const [typed, setTyped] = useState("");
  const words = typed.trim();
  // One request once the typing pauses, not one a letter.
  const settled = useDebouncedValue(words, 250);
  const isElsewhere = words !== "" && board.pages.length > 1;
  const everywhere = useBoardOutline(board.id, isElsewhere);
  const boards = useSearchBoards(settled);
  const projects = useProjects();
  const canEdit = board.myAccess === "edit";
  const choices = useActsOn(engine, screenActs, canEdit ? sends : null);
  /** A choice's answers, an entry each: a page is found by its name. */
  const actsOn = (ids: readonly string[]) =>
    choices(ids).flatMap((group) =>
      group.flatMap((act) => ("among" in act ? act.among.map((one) => one.act) : act)),
    );
  const allowed = (all: readonly BoardAct[]) => all.filter(({ id }) => canEdit || LOOKING.has(id));
  const selection = selected.length > 0 ? allowed(actsOn(selected)) : [];
  const mac = isMac();
  const step = (chord: "undo" | "redo", icon: BoardAct["icon"]): BoardAct => ({
    id: chord,
    label: tb(chord),
    icon,
    keys: shortcutOf(chord, mac).label,
    run: () => onStep(chord),
  });
  const everyAct = [
    ...allowed(actsOn([])),
    ...(canEdit && steps.canUndo ? [step("undo", Undo2)] : []),
    ...(canEdit && steps.canRedo ? [step("redo", Redo2)] : []),
    ...acts,
  ];
  const offered = {
    selection,
    screens: board.page.screens.map(({ id, title }) => ({
      id,
      label: title,
      icon: AppWindow,
      run: () => engine.show(new Set([id])),
    })),
    sections: board.page.nodes
      .filter(({ kind }) => kind !== "object")
      .map(({ id, name }) => ({
        id,
        label: name,
        icon: Frame,
        run: () => engine.show(new Set([id])),
      })),
    // What is written on the board, found by its words: a drawing without any has no name to type.
    drawings: board.page.nodes.flatMap(({ id, object }) => {
      const label = object ? drawnWords(object) : "";
      const run = () => engine.show(new Set([id]));
      return object && label ? [{ id, label, icon: PAGE_ICONS[drawnKind(object)], run }] : [];
    }),
    pages: board.pages
      .filter(({ id }) => id !== board.page.id)
      .map(({ id, name }) => ({ id, label: name, icon: File, run: () => openPage(id) })),
    // What is offered for the selection is said once.
    acts: everyAct.filter((act) => !selection.some(({ id }) => id === act.id)),
    elsewhere: (everywhere.data?.screens ?? [])
      .filter(({ pageId }) => pageId !== board.page.id)
      .map(({ id, title, pageId, page }) => ({
        id,
        label: title,
        icon: AppWindow,
        hint: page,
        run: () => openPage(pageId, id),
      })),
    boards: (boards.data ?? [])
      .filter(({ id }) => id !== board.id)
      .map(({ id, name, projectId }) => ({
        id,
        label: name,
        icon: LayoutDashboard,
        hint: projects.data?.find((project) => project.id === projectId)?.name,
        run: () => openBoard(id),
      })),
  };
  const groups = paletteGroups(offered, words);
  const count = groups.reduce((sum, { items }) => sum + items.length, 0);

  return (
    <Command groups={groups} typed={typed} onType={setTyped}>
      <CommandInput label={t("field")} />
      <CommandList>
        {(group: PaletteGroup) => (
          <CommandGroup key={group.kind} label={t(`groups.${group.kind}`)} items={group.items}>
            {(entry: PaletteEntry) => (
              <CommandItem key={entry.id} value={entry} onSelect={() => choose(entry.run)}>
                <entry.icon aria-hidden />
                <span className="min-w-0 truncate">{entry.label}</span>
                {entry.hint || entry.keys ? (
                  <span className="ms-auto max-w-1/3 shrink-0 truncate type-caption text-muted-foreground">
                    {entry.hint ?? entry.keys}
                  </span>
                ) : null}
              </CommandItem>
            )}
          </CommandGroup>
        )}
      </CommandList>
      {isElsewhere ? (
        <QueryState query={everywhere} line skeleton={null} error={t("elsewhereError")}>
          {() => null}
        </QueryState>
      ) : null}
      {words !== "" && settled === words ? (
        <QueryState query={boards} line skeleton={null} error={t("boardsError")}>
          {() =>
            count === 0 && !(isElsewhere && everywhere.data === undefined) ? (
              <p className="px-3 py-2 text-muted-foreground">{t("none", { words })}</p>
            ) : null
          }
        </QueryState>
      ) : null}
      <LiveRegion className="sr-only">{words === "" ? "" : t("found", { count })}</LiveRegion>
    </Command>
  );
}
