"use client";

import { useArchivePage } from "@app/data/modules/boards/hooks";
import type { PageTabDTO } from "@app/types/modules/boards/dto";
import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Hint } from "@/components/ui/tooltip";
import { useOutcome } from "@/hooks/use-outcome";

/**
 * BRD-51: the open page's menu, beside its tab: rename it, or send it to the archives once
 * confirmed, the board keeping its last page. Loaded once the board shows, out of its first load.
 */
export function PageMenu({
  page,
  last,
  open,
  onOpenChange,
  onRename,
  onArchived,
  finalFocus,
}: {
  page: PageTabDTO;
  last: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRename: () => void;
  onArchived: () => void;
  /** The tab focused again as the confirmation closes; `true` once it is gone, for the dialog to choose. */
  finalFocus: () => boolean;
}) {
  const t = useTranslations("boards.board.pageTab");
  const archive = useArchivePage();
  const say = useOutcome("boards.errors");
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      <DropdownMenu open={open} onOpenChange={onOpenChange} modal={false}>
        <Hint label={t("menu", { name: page.name })} side="bottom">
          <DropdownMenuTrigger
            render={
              <Button variant="ghost" size="icon-sm" aria-label={t("menu", { name: page.name })}>
                <ChevronDown aria-hidden />
              </Button>
            }
          />
        </Hint>
        <DropdownMenuContent align="start">
          <DropdownMenuItem onSelect={onRename}>{t("rename")}</DropdownMenuItem>
          <DropdownMenuItem
            variant="destructive"
            disabled={last}
            onSelect={() => setConfirming(true)}
          >
            {t("archive")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t("archiveTitle", { name: page.name })}
        description={t("archiveDescription")}
        confirmLabel={t("archive")}
        destructive
        onConfirm={async () => {
          setConfirming(false);
          if (await say(archive.mutateAsync(page.id))) onArchived();
        }}
        finalFocus={finalFocus}
      />
    </>
  );
}
