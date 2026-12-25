"use client";

import { useChangeDesign, useDesignSurvey } from "@app/data/modules/design/hooks";
import type { DesignChangeResultDTO, DesignSurveyDTO } from "@app/types/modules/design/dto";
import { Paintbrush } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { BoardColumns, BoardPage } from "@/components/board-page";
import { LiveRegion } from "@/components/live-region";
import { useFailure } from "@/components/page-banner";
import { NothingToShow, QueryState } from "@/components/query-state";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { UnsavedChanges } from "@/components/unsaved-changes";
import { useOutcome } from "@/hooks/use-outcome";
import { useRelativeTime } from "@/hooks/use-relative-time";
import { useRouter } from "@/i18n/navigation";
import { errorKeyOf } from "@/lib/error-key";
import { loadable } from "@/lib/loadable";
import { type Choices, effectOf, linesOf, takenOf } from "../survey-lines";
import { useUndo } from "../use-undo";
import { SurveyBlocks } from "./survey-blocks";
import { SurveyColors, SurveyLengths, SurveySkeleton } from "./survey-values";

/** Its window comes with it, as it first opens. */
const SurveyEffect = loadable(() => import("./survey-effect").then((m) => m.SurveyEffect));

const ALL_TAKEN: Choices = { left: new Set(), names: {} };

/**
 * What a board's screens write in full, and the tokens that would hold it (DSG-11): taken line by
 * line, put in every screen at once, and taken back the same way.
 */
export function SurveyPage({
  board,
  page,
}: {
  board: {
    id: string;
    name: string;
    pages: readonly { id: string; name: string }[];
    canEdit: boolean;
  };
  /** The page whose screens alone are read, `null` for the whole board. */
  page: string | null;
}) {
  const t = useTranslations("design.survey");
  const router = useRouter();
  const survey = useDesignSurvey(board.id, page);
  const change = useChangeDesign(board.id);
  const say = useOutcome("design.errors");
  const failed = useFailure();
  const [choices, setChoices] = useState(ALL_TAKEN);
  // The names the files hold: one given since is asked about before the page is left.
  const [written, setWritten] = useState(choices.names);
  const [seen, setSeen] = useState(false);
  const [skipped, setSkipped] = useState<DesignChangeResultDTO["skipped"]>([]);
  const groups = survey.data?.groups ?? [];
  const { lines, wrong } = linesOf({ groups }, choices);
  const screens = (survey.data?.files ?? []).filter((file) => !file.startsWith("parts/"));
  const touched = new Set(takenOf(groups, choices).flatMap(({ group }) => group.files));
  const first = screens.find((file) => touched.has(file)) ?? screens[0];
  const params = { boardId: board.id };

  async function apply() {
    const made = await say(change.mutateAsync({ ...(page ? { page } : {}), lines }));
    // Whatever it answers is said on the page, which the effect covers.
    setSeen(false);
    if (!made) return;
    setSkipped(made.value.skipped);
    if (made.value.id === null) return failed(t("nothing"));
    setWritten(choices.names);
    toast.success(t("applied", { count: made.value.files.length }));
  }

  const applying = board.canEdit ? (
    <Button
      size="sm"
      disabled={lines.length === 0 || wrong.size > 0}
      pending={change.isPending}
      onClick={() => void apply()}
    >
      {t("apply", { count: lines.length })}
    </Button>
  ) : null;

  return (
    <BoardPage
      board={board}
      title={t("title")}
      actions={
        <>
          {board.pages.length > 1 && (
            <Select<string>
              value={page ?? ""}
              onValueChange={(next) =>
                router.replace(
                  {
                    pathname: "/boards/[boardId]/survey",
                    params,
                    ...(next ? { query: { page: next } } : {}),
                  },
                  { scroll: false },
                )
              }
            >
              <SelectTrigger
                size="sm"
                aria-label={t("scope")}
                className="data-placeholder:text-foreground"
              >
                <SelectValue>
                  {board.pages.find((one) => one.id === page)?.name ?? t("all")}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="">{t("all")}</SelectItem>
                {board.pages.map((one) => (
                  <SelectItem key={one.id} value={one.id}>
                    {one.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Button
            variant="secondary"
            size="sm"
            disabled={lines.length === 0 || first === undefined}
            onClick={() => setSeen(true)}
          >
            {t("effect.open")}
          </Button>
          {applying}
        </>
      }
    >
      <UnsavedChanges when={choices.names !== written} />
      {seen && first !== undefined ? (
        <SurveyEffect
          board={board}
          screens={screens}
          first={first}
          css={effectOf(groups, choices)}
          action={applying}
          onClose={() => setSeen(false)}
        />
      ) : null}
      <QueryState
        query={survey}
        skeleton={
          <BoardColumns>
            <SurveySkeleton />
          </BoardColumns>
        }
        error={(error) => t(errorKeyOf(error) === "VALIDATION_ERROR" ? "tooLarge" : "loadError")}
        retries={(error) => errorKeyOf(error) !== "VALIDATION_ERROR"}
      >
        {(data) => {
          const told = (
            <>
              {board.canEdit && data.last && <Last key={data.last.id} last={data.last} />}
              <LiveRegion>{skipped.length > 0 ? <Skipped files={skipped} /> : null}</LiveRegion>
            </>
          );
          if (data.groups.length + data.blocks.length === 0)
            return (
              <div className="md:px-8 md:py-4">
                {told}
                <NothingToShow
                  icon={Paintbrush}
                  title={t("empty.title")}
                  description={t("empty.description")}
                />
              </div>
            );
          const shown = { survey: data, choices, onChoose: board.canEdit ? setChoices : null };
          return (
            <BoardColumns
              end={
                data.blocks.length > 0 ? <SurveyBlocks board={board} blocks={data.blocks} /> : null
              }
            >
              <div className="gap-(--spacing-section)">
                {told}
                <SurveyColors {...shown} wrong={wrong} />
                <SurveyLengths {...shown} kind="size" />
                <SurveyLengths {...shown} kind="radius" />
              </div>
            </BoardColumns>
          );
        }}
      </QueryState>
    </BoardPage>
  );
}

/** The last change still in the files, and the way back from it. */
function Last({ last }: { last: NonNullable<DesignSurveyDTO["last"]> }) {
  const t = useTranslations("design.survey");
  const { undo, pending } = useUndo();
  const { ago } = useRelativeTime();
  return (
    <section
      aria-label={t("last.title")}
      className="flex flex-wrap items-center justify-between gap-3"
    >
      <p className="flex flex-wrap items-baseline gap-x-2 type-body">
        <span className="type-body-strong">{t("last.title")}</span>
        <span className="text-muted-foreground">
          {t("last.text", { count: last.files, ago: ago(last.createdAt) })}
        </span>
      </p>
      <Button variant="secondary" size="sm" pending={pending} onClick={() => void undo(last.id)}>
        {t("last.undo")}
      </Button>
    </section>
  );
}

function Skipped({ files }: { files: DesignChangeResultDTO["skipped"] }) {
  const t = useTranslations("design.survey.skipped");
  return (
    <section className="flex flex-col gap-2">
      <h2 className="type-body-strong">{t("title", { count: files.length })}</h2>
      <ul className="flex flex-col gap-1 type-body text-muted-foreground">
        {files.map(({ path, why }) => (
          <li key={path} className="wrap-anywhere">
            <span className="text-foreground">{path}</span> {t(`why.${why}`)}
          </li>
        ))}
      </ul>
    </section>
  );
}
