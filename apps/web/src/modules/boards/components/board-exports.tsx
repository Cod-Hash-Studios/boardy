"use client";

import { useCreateExport, useExport } from "@app/data/modules/screens/hooks";
import type { ExportDTO } from "@app/types/modules/screens/dto";
import type { CreateExportInput } from "@app/types/modules/screens/inputs";
import { Ellipsis } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { QueryState } from "@/components/query-state";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Hint } from "@/components/ui/tooltip";
import { useErrorMessage } from "@/hooks/use-error-message";
import type { BarAct } from "./board-bar";

/** What is selected on the page, as the exports read it. */
export interface ExportSelection {
  /** The screens selected, in the page's order. */
  screens: readonly string[];
  /** The one section selected, if one is. */
  section: string | null;
}

/**
 * What a board is asked now and then, each by its name behind the bar's one button: the acts given,
 * then its exports (Exports): the screens selected as PNG, the section selected or
 * the page as PDF, the board as an archive. Each export is a job: its readiness is said beside the
 * menu, and its file is fetched once ready.
 */
export function BoardMore({
  acts,
  boardId,
  pageId,
  selection,
  open,
  onOpenChange,
}: {
  acts: readonly BarAct[];
  boardId: string;
  pageId: string;
  selection: ExportSelection;
  /** Held by the editor, whose menu has an entry that opens this one; left out, the menu holds itself. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const t = useTranslations("boards.exports");
  const tBoard = useTranslations("boards.board");
  const create = useCreateExport();
  const errorMessage = useErrorMessage("screens.errors");
  const [made, setMade] = useState<{ id: string; kind: ExportDTO["kind"] } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const start = async (input: CreateExportInput) => {
    setFailure(null);
    try {
      const answer = await create.mutateAsync({ boardId, input });
      setMade({ id: answer.id, kind: answer.kind });
    } catch (error) {
      setFailure(errorMessage(error));
    }
  };
  return (
    <>
      <DropdownMenu open={open} onOpenChange={onOpenChange}>
        <Hint label={tBoard("more")} side="bottom">
          <DropdownMenuTrigger
            render={<Button variant="ghost" size="icon-sm" pending={create.isPending} />}
          >
            <Ellipsis aria-hidden />
          </DropdownMenuTrigger>
        </Hint>
        <DropdownMenuContent align="end" className="min-w-64">
          <DropdownMenuGroup>
            {acts.map(({ id, label, icon: Icon, run }) => (
              <DropdownMenuItem key={id} onSelect={run}>
                <Icon aria-hidden />
                {label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
          <DropdownMenuGroup>
            <DropdownMenuLabel>{t("label")}</DropdownMenuLabel>
            <DropdownMenuItem
              disabled={selection.screens.length === 0}
              onSelect={() => void start({ kind: "png", screens: [...selection.screens] })}
            >
              {t("png", { count: selection.screens.length })}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={selection.section === null}
              onSelect={() =>
                selection.section && void start({ kind: "pdf", section: selection.section })
              }
            >
              {t("section")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void start({ kind: "pdf", page: pageId })}>
              {t("page")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void start({ kind: "archive" })}>
              {t("archive")}
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <div role="status" className="contents">
        {failure ? (
          <span className="order-last basis-full text-end type-caption text-destructive-text">
            {failure}
          </span>
        ) : made ? (
          <Readiness key={made.id} id={made.id} onDone={() => setMade(null)} />
        ) : null}
      </div>
    </>
  );
}

/** One export as its job goes: preparing, then its file to fetch, or its failure. */
function Readiness({ id, onDone }: { id: string; onDone: () => void }) {
  const t = useTranslations("boards.exports");
  const job = useExport(id);
  return (
    <QueryState query={job} line skeleton="h-5 w-40" error={t("failed")}>
      {(data) => <Job job={data} onDone={onDone} />}
    </QueryState>
  );
}

function Job({ job, onDone }: { job: ExportDTO; onDone: () => void }) {
  const t = useTranslations("boards.exports");
  const url = job.status === "ready" ? job.url : null;
  // Fetched as it becomes ready; the link stays for a second try or a blocked download.
  useEffect(() => {
    if (!url) return;
    const link = document.createElement("a");
    link.href = url;
    link.rel = "noopener";
    link.download = "";
    link.click();
  }, [url]);
  const close = (
    <Button variant="ghost" size="sm" onClick={onDone}>
      {t("dismiss")}
    </Button>
  );
  if (job.status === "failed")
    return (
      <span className="order-last flex basis-full items-center justify-end gap-2 type-caption text-destructive-text">
        {job.failure === "too_large" ? t("tooLarge") : t("failed")}
        {close}
      </span>
    );
  if (url)
    return (
      <span className="order-last flex basis-full items-center justify-end gap-2 type-caption text-muted-foreground">
        {t("ready", { kind: job.kind })}
        <a href={url} download className={buttonVariants({ variant: "secondary", size: "sm" })}>
          {t("download")}
        </a>
        {close}
      </span>
    );
  return (
    <span className="order-last basis-full text-end type-caption text-muted-foreground">
      {t("preparing", { kind: job.kind })}
    </span>
  );
}
