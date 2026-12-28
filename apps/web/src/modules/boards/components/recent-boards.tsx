"use client";

import { useRecentBoards, useSearchBoards } from "@app/data/modules/boards/hooks";
import { useProjects } from "@app/data/modules/projects/hooks";
import { Clock, SearchX } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { AheadLink } from "@/components/ahead-link";
import { Ambience } from "@/components/ambience";
import { HomeSearch } from "@/components/home-search";
import { Page } from "@/components/page";
import { NothingToShow, QueryState } from "@/components/query-state";
import { BoardCardsSkeleton } from "@/components/skeletons";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { holds } from "./holds";
import { BoardCard, lightOf } from "./project-boards";

/** A folder's mark, small, which `projects` draws. */
type MarkOf = (projectId: string) => ReactNode;

/**
 * BRD-49: the organization's boards last changed, any project's, under one search: over what is on
 * the page at once, then over every other board and folder as the API answers.
 */
export function RecentBoards({ markOf }: { markOf: MarkOf }) {
  const t = useTranslations("boards.recents");
  const boards = useRecentBoards();
  const [words, setWords] = useState("");
  return (
    <Page width="wide">
      <header className="home-head">
        <Ambience pictures={lightOf(boards.data ?? [])} />
        <h1 className="home-title">{t("title")}</h1>
        <HomeSearch label={t("search")} value={words} onSearch={setWords} />
      </header>
      <QueryState query={boards} skeleton={<BoardCardsSkeleton count={6} />} error={t("loadError")}>
        {(list) => {
          if (list.length === 0 && !words.trim())
            return <NothingToShow icon={Clock} title={t("emptyTitle")} description={t("empty")} />;
          const shown = list.filter((board) => holds(words, board.name, board.projectName));
          return (
            <div className="flex flex-col gap-(--spacing-section)">
              {shown.length > 0 && (
                <ul className="board-grid">
                  {shown.map((board) => (
                    <li key={board.id} className="group">
                      <BoardCard board={board} project={board.projectName} />
                    </li>
                  ))}
                </ul>
              )}
              {words.trim() && (
                <Elsewhere
                  words={words}
                  shown={new Set(shown.map(({ id }) => id))}
                  markOf={markOf}
                />
              )}
            </div>
          );
        }}
      </QueryState>
    </Page>
  );
}

/** The folders a search names, then the boards it finds that the page does not show, one line each. */
function Elsewhere({
  words,
  shown,
  markOf,
}: {
  words: string;
  shown: ReadonlySet<string>;
  markOf: MarkOf;
}) {
  const t = useTranslations("boards.recents");
  const projects = useProjects().data ?? [];
  const settled = useDebouncedValue(words.trim());
  const found = useSearchBoards(settled).data;
  const folders = projects.filter(({ name }) => holds(words, name));
  const others = (found ?? []).filter(({ id, name }) => holds(words, name) && !shown.has(id));
  if (folders.length + others.length === 0)
    // Not said before the API has answered these very words.
    return shown.size > 0 || !found || settled !== words.trim() ? null : (
      <NothingToShow
        icon={SearchX}
        title={t("noneFoundTitle")}
        description={t("noneFound", { q: settled })}
      />
    );
  return (
    <ul aria-label={t("elsewhere")} className="home-found">
      {folders.map(({ id, name }) => (
        <li key={id}>
          <AheadLink
            href={{ pathname: "/projects/[projectId]", params: { projectId: id } }}
            className="home-found-line focus-visible:focus-ring focus-visible:ring-ring"
          >
            {markOf(id)}
            <span className="truncate type-body-strong">{name}</span>
            <span className="text-muted-foreground">{t("folder")}</span>
          </AheadLink>
        </li>
      ))}
      {others.map(({ id, name, projectId }) => (
        <li key={id}>
          <AheadLink
            href={{ pathname: "/boards/[boardId]", params: { boardId: id } }}
            className="home-found-line focus-visible:focus-ring focus-visible:ring-ring"
          >
            {markOf(projectId)}
            <span className="truncate type-body-strong">{name}</span>
            <span className="truncate text-muted-foreground">
              {projects.find((one) => one.id === projectId)?.name}
            </span>
          </AheadLink>
        </li>
      ))}
    </ul>
  );
}
