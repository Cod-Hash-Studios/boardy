import { useBoard } from "@app/data/modules/boards/hooks";
import { useProject, useProjectRules } from "@app/data/modules/projects/hooks";
import type { useProposals } from "@app/data/modules/proposals/hooks";
import type { ProposalDTO } from "@app/types/modules/proposals/dto";
import { ListChecks } from "lucide-react";
import { useTranslations } from "next-intl";
import { BoardColumns, BoardSide } from "@/components/board-page";
import { BoardWindow } from "@/components/board-window";
import { NothingToShow, QueryState } from "@/components/query-state";
import { EntriesSkeleton } from "@/components/skeletons";
import { Skeleton } from "@/components/ui/skeleton";
import { AddRule } from "./add-rule";
import type { Frame } from "./board-proposals";
import { Decided } from "./decided";
import { Thumb } from "./pages";
import { currentPage, type PlacedScreen, pageOf } from "./places";

/** What was decided behind one screen or section, the last first. */
interface Entry {
  key: string;
  name: string;
  kept: ProposalDTO | undefined;
  discarded: ProposalDTO[];
}

function entriesOf(proposals: readonly ProposalDTO[]): Entry[] {
  const at = ({ decision }: ProposalDTO) => Date.parse(decision?.at ?? "");
  const decided = proposals
    .filter((one) => one.decision)
    .toSorted((one, other) => at(other) - at(one));
  return [...Map.groupBy(decided, (one) => one.screenId ?? one.sectionId ?? "")].map(
    ([key, held]) => ({
      key,
      name: held[0]?.screens[0]?.title ?? "",
      kept: held.find((one) => one.state === "kept"),
      discarded: held.filter((one) => one.state === "discarded"),
    }),
  );
}

/** PRP-22: every decision of the board on one screen, beside the rules its agents read. */
export function DecisionsJournal({
  boardId,
  proposals,
  screens,
  projectId,
  mayDecide,
  frame,
  onClose,
}: {
  boardId: string;
  proposals: ReturnType<typeof useProposals>;
  screens: readonly PlacedScreen[];
  projectId: string;
  mayDecide: boolean;
  frame: Frame;
  onClose: () => void;
}) {
  const t = useTranslations("proposals.journal");
  const board = useBoard(boardId);
  // None for a guest of the board alone, who reaches no rule of its project.
  const access = useProject(projectId).data?.myAccess;
  return (
    <BoardWindow title={t("title")} about={board.data?.name} onClose={onClose}>
      <div className="flex flex-1 flex-col px-3 pb-3">
        <BoardColumns
          end={access ? <Rules projectId={projectId} mayAdd={access === "edit"} /> : null}
        >
          <QueryState query={proposals} skeleton={<JournalSkeleton />} error={t("loadError")}>
            {(all) => {
              const entries = entriesOf(all);
              return entries.length === 0 ? (
                <NothingToShow
                  icon={ListChecks}
                  title={t("empty.title")}
                  description={t("empty.description")}
                />
              ) : (
                <ul className="flex flex-col gap-12">
                  {entries.map((entry) => (
                    <Decisions
                      key={entry.key}
                      entry={entry}
                      screens={screens}
                      mayDecide={mayDecide}
                      frame={frame}
                    />
                  ))}
                </ul>
              );
            }}
          </QueryState>
        </BoardColumns>
      </div>
    </BoardWindow>
  );
}

function JournalSkeleton() {
  return (
    <div className="flex flex-col gap-12">
      {["first", "second"].map((one) => (
        <div key={one} className="flex flex-col gap-4 sm:flex-row sm:gap-8">
          <Skeleton decorative className="h-50 w-80 max-w-full rounded-surface" />
          <EntriesSkeleton rows={2} className="flex-1" />
        </div>
      ))}
    </div>
  );
}

function Decisions({
  entry: { name, kept, discarded },
  screens,
  mayDecide,
  frame,
}: {
  entry: Entry;
  screens: readonly PlacedScreen[];
  mayDecide: boolean;
  frame: Frame;
}) {
  // Its size is known for a screen of the page alone: one elsewhere shows no picture.
  const drawn = (proposal: ProposalDTO, w: number, h: number) => {
    const [page] = screens.flatMap((screen) => pageOf(proposal, screen) ?? []);
    return page ? <Thumb page={page} w={w} h={h} frame={frame} /> : null;
  };
  // None kept, the screen stayed as it is.
  const [stayed] = kept
    ? []
    : screens.flatMap((screen) =>
        discarded.some((one) => pageOf(one, screen)) ? (currentPage(screen) ?? []) : [],
      );
  return (
    <li className="flex flex-col gap-4 sm:flex-row sm:gap-8">
      {kept ? drawn(kept, 320, 200) : null}
      {stayed ? <Thumb page={stayed} w={320} h={200} frame={frame} /> : null}
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <h3 className="type-title wrap-anywhere">{name}</h3>
        {kept ? <Decided proposal={kept} mayDecide={mayDecide} large /> : null}
        {discarded.map((one) => (
          <div key={one.id} className="flex items-start gap-3">
            {drawn(one, 96, 60)}
            <div className="min-w-0 flex-1">
              <Decided proposal={one} mayDecide={mayDecide} />
            </div>
          </div>
        ))}
      </div>
    </li>
  );
}

/** The project's `rules.md`, a line each, and one more added at its end. */
function Rules({ projectId, mayAdd }: { projectId: string; mayAdd: boolean }) {
  const t = useTranslations("proposals.journal");
  const rules = useProjectRules(projectId);
  return (
    <BoardSide side="end" aria-label={t("rules")}>
      <div className="flex flex-col gap-1">
        <h3 className="type-body-strong">{t("rules")}</h3>
        <p className="type-caption text-muted-foreground">{t("rulesHint")}</p>
      </div>
      <QueryState query={rules} skeleton={<EntriesSkeleton rows={2} />} error={t("rulesError")}>
        {({ text }) => {
          const lines = [...new Set(text.split("\n").map((line) => line.trim()))].filter(Boolean);
          return lines.length === 0 ? (
            <p className="type-body text-muted-foreground">{t("noRule")}</p>
          ) : (
            <ul className="flex flex-col gap-3">
              {lines.map((line) => (
                <li key={line} className="type-body wrap-anywhere">
                  {line.replace(/^(?:[-*]|#+)\s+/, "")}
                </li>
              ))}
            </ul>
          );
        }}
      </QueryState>
      {mayAdd ? <AddRule projectId={projectId} /> : null}
    </BoardSide>
  );
}
