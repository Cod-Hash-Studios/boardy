"use client";

import type { BoardDTO } from "@app/types/modules/boards/dto";
import { useTranslations } from "next-intl";
import { ResponsiveDialog } from "@/components/responsive-dialog";
import { aboutBoard } from "./library-about";
import { LibraryWall } from "./library-wall";

/** The library on a phone, a sheet to look through (LIB-16). */
export function LibrarySheet({
  board,
  open,
  onOpenChange,
}: {
  board: BoardDTO;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("boards.board.library");
  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange} title={t("title")}>
      <div className="flex h-(--size-sheet-max) min-h-0 flex-col gap-3">
        <LibraryWall boardId={board.id} about={aboutBoard(board.name, board.page)} shown={open} />
      </div>
    </ResponsiveDialog>
  );
}
