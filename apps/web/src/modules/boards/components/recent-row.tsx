"use client";

import { useRecentBoards } from "@app/data/modules/boards/hooks";
import { useTranslations } from "next-intl";
import { HomeLine } from "@/components/home-line";
import { BoardCard } from "./project-boards";

/** As many as the home's one row holds. */
const SHOWN = 4;

/** The boards last changed, one row of them on the home, and the way to them all (BRD-49). */
export function RecentRow() {
  const t = useTranslations("boards.recents");
  const boards = (useRecentBoards().data ?? []).slice(0, SHOWN);
  // None yet, or not read: the home is its field, and Recents says why.
  if (boards.length === 0) return null;
  return (
    <section aria-labelledby="home-recents">
      <HomeLine id="home-recents" title={t("title")} all={t("all")} href="/recents" />
      <ul className="board-grid board-row">
        {boards.map((board) => (
          <li key={board.id} className="group">
            <BoardCard board={board} project={board.projectName} />
          </li>
        ))}
      </ul>
    </section>
  );
}
