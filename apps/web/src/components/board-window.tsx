import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { BOARD_ABOUT, BOARD_GROUND, BOARD_TITLE, BoardBars } from "@/components/board-page";
import { PageBanner } from "@/components/page-banner";
import { buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Hint } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/** What opens over a board and fills the window, laid as a page opened from it: closed, the board is as it was. */
export function BoardWindow({
  title,
  about,
  views,
  actions,
  onClose,
  children,
}: {
  title: string;
  /** The board, or the part of it, it is about. */
  about: ReactNode;
  views?: ReactNode;
  actions?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const t = useTranslations("common");
  return (
    <Dialog open onOpenChange={(next) => next || onClose()}>
      <DialogContent
        showCloseButton={false}
        className={cn(
          "inset-0 mx-0 flex max-h-none max-w-none translate-y-0 flex-col gap-0 rounded-none p-0",
          BOARD_GROUND,
        )}
      >
        {/* It covers the page, whose own says a refusal under it. */}
        <PageBanner className="z-30" />
        <BoardBars
          named={
            <>
              <Hint label={t("close")} side="bottom">
                <DialogClose className={buttonVariants({ variant: "ghost", size: "icon-sm" })}>
                  <X aria-hidden />
                </DialogClose>
              </Hint>
              <DialogTitle className={BOARD_TITLE}>{title}</DialogTitle>
              <DialogDescription className={BOARD_ABOUT}>{about}</DialogDescription>
            </>
          }
          views={views}
          actions={actions}
        />
        {children}
      </DialogContent>
    </Dialog>
  );
}
