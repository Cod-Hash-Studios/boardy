"use client";

import { useArchiveBoard } from "@app/data/modules/boards/hooks";
import type { BoardCardDTO } from "@app/types/modules/boards/dto";
import { Copy, MoreHorizontal, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { ConfirmAction } from "@/components/confirm-action";
import { ResponsiveDialog } from "@/components/responsive-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Hint } from "@/components/ui/tooltip";
import { useOutcome } from "@/hooks/use-outcome";
import { CopyBoard } from "./copy-board";

/**
 * What is done with a board from its card (PRJ-08, BRD-47): copied, to this project or another the
 * person may create a board in, or deleted. A small button at the card's corner, seen under the
 * pointer and at the keyboard's focus; a reader who may neither copy nor delete has none.
 */
export function BoardCardMenu({
  board,
  projectId,
  canCreate,
}: {
  board: BoardCardDTO;
  projectId: string;
  canCreate: boolean;
}) {
  const t = useTranslations("boards.grid");
  const tSettings = useTranslations("boards.settings");
  const anchor = useRef<HTMLButtonElement>(null);
  const [copying, setCopying] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const archive = useArchiveBoard();
  const say = useOutcome("boards.errors");
  const mayDelete = board.myAccess === "edit";
  return (
    <>
      <DropdownMenu>
        <Hint label={t("actions", { name: board.name })} side="top">
          <DropdownMenuTrigger
            render={
              <Button
                ref={anchor}
                variant="secondary"
                size="icon-sm"
                // Over the card's corner: seen as the card is pointed at, or holds the focus.
                className="absolute end-5 top-5 opacity-0 transition-opacity duration-(--duration-fast) ease-(--ease-out) group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 pointer-coarse:opacity-100"
              />
            }
          >
            <MoreHorizontal aria-hidden />
          </DropdownMenuTrigger>
        </Hint>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setCopying(true)}>
            <Copy aria-hidden />
            {t("duplicate")}
          </DropdownMenuItem>
          {mayDelete ? (
            <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(true)}>
              <Trash2 aria-hidden />
              {tSettings("delete")}
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <ResponsiveDialog
        open={copying}
        onOpenChange={setCopying}
        title={t("copy.title", { name: board.name })}
      >
        <CopyBoard
          board={board}
          projectId={canCreate ? projectId : null}
          open={copying}
          onDone={() => setCopying(false)}
        />
      </ResponsiveDialog>
      <ConfirmAction
        open={deleting}
        onOpenChange={setDeleting}
        anchor={anchor}
        title={tSettings("deleteTitle", { name: board.name })}
        description={tSettings("deleteDescription")}
        confirmLabel={tSettings("delete")}
        destructive
        onConfirm={() =>
          void say(archive.mutateAsync(board.id), {
            done: tSettings("deleted", { name: board.name }),
          })
        }
      />
    </>
  );
}
