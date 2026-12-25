"use client";

import { useRecentBoards } from "@app/data/modules/boards/hooks";
import type { RecentBoardDTO } from "@app/types/modules/boards/dto";
import { dayIn, dayStartIn } from "@app/utils/calendar";
import { Clock } from "lucide-react";
import { useTimeZone, useTranslations } from "next-intl";
import { Page } from "@/components/page";
import { NothingToShow, QueryState } from "@/components/query-state";
import { BoardCardsSkeleton } from "@/components/skeletons";
import { BOARD_GRID, BoardCard, PreviewsReady } from "./project-boards";

const PERIODS = ["today", "yesterday", "week", "month", "older"] as const;
type Period = (typeof PERIODS)[number];

/** When a board last changed, by the person's days: today, yesterday, this week, this month, earlier. */
function periodOf(changedAt: string, now: Date, zone: string): Period {
  const start = (instant: Date) => dayStartIn(dayIn(instant, zone), zone).getTime();
  // Days apart, rounded: a day of a clock change lasts 23 or 25 hours.
  const days = Math.round((start(now) - start(new Date(changedAt))) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 7) return "week";
  if (days < 30) return "month";
  return "older";
}

/**
 * BRD-49: the organization's boards last changed, any project's, as Figma's recent files: under the
 * title a folder's page has, grouped by when they changed.
 */
export function RecentBoards() {
  const t = useTranslations("boards.recents");
  const boards = useRecentBoards();
  return (
    <Page width="wide">
      <header className="flex flex-col gap-1 pt-(--spacing-section)">
        <h1 className="type-display">{t("title")}</h1>
        <p className="type-body text-muted-foreground">{t("description")}</p>
      </header>
      <QueryState query={boards} skeleton={<BoardCardsSkeleton count={6} />} error={t("loadError")}>
        {(list) =>
          list.length > 0 ? (
            <PreviewsReady boards={list} skeleton={<BoardCardsSkeleton count={6} />}>
              <Grouped list={list} />
            </PreviewsReady>
          ) : (
            <NothingToShow icon={Clock} title={t("emptyTitle")} description={t("empty")} />
          )
        }
      </QueryState>
    </Page>
  );
}

function Grouped({ list }: { list: readonly RecentBoardDTO[] }) {
  const t = useTranslations("boards.recents.groups");
  const zone = useTimeZone() ?? "UTC";
  const now = new Date();
  const groups = new Map<Period, RecentBoardDTO[]>();
  for (const board of list) {
    const period = periodOf(board.lastChangedAt, now, zone);
    groups.set(period, [...(groups.get(period) ?? []), board]);
  }
  return (
    <div className="flex flex-col gap-(--spacing-section)">
      {PERIODS.filter((period) => groups.has(period)).map((period) => (
        <section
          key={period}
          aria-labelledby={`recents-${period}`}
          className="flex flex-col gap-(--spacing-stack)"
        >
          <h2 id={`recents-${period}`} className="type-heading">
            {t(period)}
          </h2>
          <ul className={BOARD_GRID}>
            {groups.get(period)?.map((board) => (
              <li key={board.id} className="group">
                <BoardCard board={board} project={board.projectName} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
