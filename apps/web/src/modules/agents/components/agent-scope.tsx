"use client";

import { useBoards } from "@app/data/modules/boards/hooks";
import { useProjects } from "@app/data/modules/projects/hooks";
import type { AgentLinkDTO } from "@app/types/modules/agents/dto";
import type { CreateAgentLinkInput } from "@app/types/modules/agents/inputs";
import type { ProjectDTO } from "@app/types/modules/projects/dto";
import { ChevronDown, FolderOpen } from "lucide-react";
import { useTranslations } from "next-intl";
import { type Ref, useEffect, useMemo, useState } from "react";
import { QueryState } from "@/components/query-state";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { SelectItem } from "@/components/ui/select";
import { Hint } from "@/components/ui/tooltip";
import { useFormatter } from "@/hooks/use-formatter";
import { cn } from "@/lib/utils";

/** An entry ticked: a project or a board, by id. */
export type ScopeEntry = CreateAgentLinkInput["scope"][number];

/** A link's scope as the API answers it, each entry named, a board's with its project. */
type NamedScope = AgentLinkDTO["scope"];

/** A board a link reaches, offered to the command it is linked by. */
export type ReachedBoard = { id: string; name: string };

const holds = (scope: readonly ScopeEntry[], kind: ScopeEntry["kind"], id: string) =>
  scope.some((entry) => entry.kind === kind && entry.id === id);

/**
 * AGT-10: the person's own projects and boards, to tick; never wider than their access, since
 * the API lists only what they may open. A project ticked opens all its boards; a guest's project,
 * seen through a board shared with them, offers its boards alone.
 */
export function ScopePicker({
  value,
  onChange,
  id,
  labelledBy,
  invalid,
  describedBy,
  ref,
}: {
  value: ScopeEntry[];
  onChange: (scope: ScopeEntry[]) => void;
  id: string;
  labelledBy: string;
  invalid: boolean;
  describedBy?: string;
  ref: Ref<HTMLFieldSetElement>;
}) {
  const t = useTranslations("agents.scope");
  const projects = useProjects();
  // The sheet and the assets are the project's: a link on its boards alone writes neither (§2.5).
  const boardsOnly = value.some((entry) => entry.kind === "board");
  return (
    <>
      <fieldset
        id={id}
        ref={ref}
        tabIndex={-1}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        aria-invalid={invalid}
        className="flex max-h-80 flex-col gap-1 overflow-y-auto rounded-surface bg-muted p-2 outline-none focus-visible:focus-ring focus-visible:ring-ring"
      >
        <QueryState
          query={projects}
          skeleton="h-24 w-full"
          error={t("loadError")}
          empty={{
            when: (data) => data.length === 0,
            icon: FolderOpen,
            title: t("noProjects"),
            description: t("required"),
          }}
        >
          {(data) =>
            data.map((project) => (
              <ProjectChoice key={project.id} project={project} value={value} onChange={onChange} />
            ))
          }
        </QueryState>
      </fieldset>
      {boardsOnly ? (
        <p role="status" className="type-caption text-muted-foreground">
          {t("boardsOnly")}
        </p>
      ) : null}
    </>
  );
}

function ProjectChoice({
  project,
  value,
  onChange,
}: {
  project: ProjectDTO;
  value: ScopeEntry[];
  onChange: (scope: ScopeEntry[]) => void;
}) {
  const t = useTranslations("agents.scope");
  const whole = holds(value, "project", project.id);
  // A guest sees the project through a board shared: its boards alone are theirs to open.
  const mayTakeWhole = project.myAccess !== null;
  const [open, setOpen] = useState(!mayTakeWhole);
  const boardsId = `scope-${project.id}`;
  const toggleWhole = (checked: boolean) =>
    onChange(
      checked
        ? [...value, { kind: "project", id: project.id }]
        : value.filter((entry) => !(entry.kind === "project" && entry.id === project.id)),
    );
  return (
    <div className="flex flex-col">
      <div className="flex min-h-(--size-input) items-center gap-2 px-2">
        {mayTakeWhole ? (
          <Label className="min-w-0 flex-1 gap-3">
            <Checkbox checked={whole} onCheckedChange={toggleWhole} />
            <span className="truncate type-body-strong">{project.name}</span>
          </Label>
        ) : (
          <span className="min-w-0 flex-1 truncate type-body-strong">{project.name}</span>
        )}
        {mayTakeWhole && !whole ? (
          <Hint label={t("showBoards", { name: project.name })}>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-expanded={open}
              aria-controls={boardsId}
              onClick={() => setOpen(!open)}
            >
              <ChevronDown
                aria-hidden
                className={cn(
                  "transition-transform duration-(--duration-fast)",
                  open && "rotate-180",
                )}
              />
            </Button>
          </Hint>
        ) : null}
      </div>
      {open && !whole ? (
        <BoardChoices id={boardsId} project={project} value={value} onChange={onChange} />
      ) : null}
    </div>
  );
}

function BoardChoices({
  id,
  project,
  value,
  onChange,
}: {
  id: string;
  project: ProjectDTO;
  value: ScopeEntry[];
  onChange: (scope: ScopeEntry[]) => void;
}) {
  const t = useTranslations("agents.scope");
  const boards = useBoards(project.id);
  return (
    <div id={id} className="flex flex-col pl-7">
      <QueryState query={boards} line skeleton="h-10 w-full" error={t("loadError")}>
        {(data) =>
          data.map((board) => (
            <Label key={board.id} className="min-h-(--size-input) gap-3 px-2">
              <Checkbox
                checked={holds(value, "board", board.id)}
                onCheckedChange={(checked) =>
                  onChange(
                    checked
                      ? [...value, { kind: "board", id: board.id }]
                      : value.filter((entry) => !(entry.kind === "board" && entry.id === board.id)),
                  )
                }
              />
              <span className="truncate type-body">{board.name}</span>
            </Label>
          ))
        }
      </QueryState>
    </div>
  );
}

/** What a link is opened on, in words: "Pomelo, the whole project", then each board ticked by its name. */
export function ScopeNames({ scope }: { scope: NamedScope }) {
  const t = useTranslations("agents.scope");
  const format = useFormatter();
  const names = scope.map((entry) =>
    entry.kind === "project" ? t("wholeProject", { name: entry.name }) : entry.name,
  );
  return <>{format.list(names, { type: "conjunction" })}</>;
}

/**
 * The boards a link reaches: each board ticked, then those of a project ticked whole, read from
 * it. As a select's `items`; without, each project's read in its states, and every board found
 * handed to `onFound`, so the command shows one at once, while the select's list is not yet open.
 */
export function ReachedBoards({
  scope,
  whole = false,
  onFound,
  items = false,
}: {
  scope: NamedScope;
  /** A link on its person's whole account: every project they reach, read here. */
  whole?: boolean;
  onFound?: (boards: readonly ReachedBoard[]) => void;
  items?: boolean;
}) {
  const projects = useProjects();
  const reached: NamedScope = whole
    ? (projects.data ?? []).map((project) => ({
        kind: "project",
        id: project.id,
        name: project.name,
        projectId: project.id,
      }))
    : scope;
  const ticked = useMemo(
    () =>
      scope
        .filter((entry) => entry.kind === "board")
        .map((entry) => ({ id: entry.id, name: entry.name })),
    [scope],
  );
  useEffect(() => {
    if (ticked.length > 0) onFound?.(ticked);
  }, [ticked, onFound]);
  return (
    <>
      {items
        ? ticked.map((board) => (
            <SelectItem key={board.id} value={board.id}>
              {board.name}
            </SelectItem>
          ))
        : null}
      {reached
        .filter((entry) => entry.kind === "project")
        .map((project) => (
          <ProjectReach key={project.id} project={project} onFound={onFound} items={items} />
        ))}
    </>
  );
}

function ProjectReach({
  project,
  onFound,
  items,
}: {
  project: NamedScope[number];
  onFound?: (boards: readonly ReachedBoard[]) => void;
  items: boolean;
}) {
  const t = useTranslations("agents.secret");
  const boards = useBoards(project.id);
  useEffect(() => {
    if (boards.data && boards.data.length > 0) onFound?.(boards.data);
  }, [boards.data, onFound]);
  if (items)
    return (boards.data ?? []).map((board) => (
      <SelectItem key={board.id} value={board.id}>
        {board.name}
      </SelectItem>
    ));
  return (
    <QueryState
      query={boards}
      line
      skeleton="h-10 w-full"
      error={t("boardsError", { name: project.name })}
    >
      {() => null}
    </QueryState>
  );
}
