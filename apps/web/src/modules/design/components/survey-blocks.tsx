"use client";

import type { DesignBlockDTO } from "@app/types/modules/design/dto";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { BoardSide } from "@/components/board-page";
import { CopyLink } from "@/components/copy-link";
import { Link } from "@/i18n/navigation";
import { calledOf, partName } from "../component-words";

/** `div.carte`: told by its tag and its class where no words name it. */
const SELECTOR = /^[a-z][a-z0-9]*[.#]/;

/** Between quotes in what a person asks: words of a file close none of them. */
const unquoted = (words: string) => words.replace(/[«»“”"]/g, "'");

/**
 * What is drawn again and again, each with the component it is, or could be (DSG-08). Making it one
 * is an agent's to write, whose words and rules change from a screen to the next: who may edit
 * copies what to ask theirs. How the files write it is not in it: the agent reads that as data.
 */
export function SurveyBlocks({
  board,
  blocks,
}: {
  board: { id: string; name: string; canEdit: boolean };
  blocks: readonly DesignBlockDTO[];
}) {
  const t = useTranslations("design.survey.blocks");
  const heading = useId();
  return (
    <BoardSide side="end" aria-labelledby={heading}>
      <div className="flex flex-col gap-1">
        <h2 id={heading} className="type-heading">
          {t("title")}
        </h2>
        <p className="type-body text-muted-foreground">{t("note")}</p>
      </div>
      <ul className="flex flex-col gap-1">
        {blocks.map((block) => {
          const name = partName(block.component);
          const called = SELECTOR.test(block.name) ? calledOf(name) : block.name;
          return (
            <li
              key={`${block.name} ${block.component}`}
              className="flex min-h-11 items-center gap-1"
            >
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-baseline justify-between gap-3">
                  <span className="type-body-strong wrap-anywhere">{called}</span>
                  <span className="shrink-0 type-label text-muted-foreground">
                    {t("uses", { uses: block.uses })}
                  </span>
                </span>
                {block.known ? (
                  <Link
                    href={{
                      pathname: "/boards/[boardId]/components",
                      params: { boardId: board.id },
                      query: { name },
                    }}
                    className="relative touch-target self-start rounded-item type-label text-muted-foreground underline underline-offset-4 outline-none hover:text-foreground focus-visible:focus-ring focus-visible:ring-ring"
                  >
                    {t("known", { name: calledOf(name) })}
                  </Link>
                ) : block.ways.length > 1 ? (
                  <span className="type-label text-muted-foreground">
                    {t("ways", { count: block.ways.length })}
                  </span>
                ) : null}
              </div>
              {board.canEdit ? (
                <span className="-me-2">
                  <CopyLink
                    size="row"
                    value={t(block.known ? "ask.known" : "ask.new", {
                      board: unquoted(board.name),
                      name: unquoted(called),
                      path: block.component,
                      files: block.files.join(", "),
                    })}
                    labels={{
                      copy: t("ask.copy", { name: called }),
                      copied: t("ask.copied"),
                      announced: t("ask.announced"),
                      refused: t("ask.refused"),
                    }}
                  />
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </BoardSide>
  );
}
