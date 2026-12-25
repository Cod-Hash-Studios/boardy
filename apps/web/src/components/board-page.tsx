import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ComponentProps, ReactNode } from "react";
import { TRANSITION } from "@/components/route-transition";
import { buttonVariants } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

/** The board's ground, for what stays over it as the rest scrolls. */
export const BOARD_GROUND = "bg-muted dark:bg-background";

/** A bar over that ground, drawn as the board's own: small buttons, a few words. */
export function BoardBar({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "quiet-fields flex min-h-11 min-w-0 items-center gap-2 rounded-surface board-surface",
        className,
      )}
      {...props}
    />
  );
}

/** What it is and the way out of it at the left, its views in the middle, what it does at the right. */
export function BoardBars({
  named,
  views,
  actions,
}: {
  named: ReactNode;
  views?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="z-20 flex flex-wrap items-center justify-between gap-2 bg-inherit p-3 md:sticky md:top-0">
      <div className="flex min-w-0 md:flex-1">
        <BoardBar className="ps-1 pe-4">{named}</BoardBar>
      </div>
      {views ? <BoardBar className="px-1">{views}</BoardBar> : null}
      <div className="flex min-w-0 md:flex-1 md:justify-end">
        {actions ? <BoardBar className="flex-wrap px-2 py-1">{actions}</BoardBar> : null}
      </div>
    </header>
  );
}

export const BOARD_TITLE = "shrink-0 type-body-strong";
export const BOARD_ABOUT = "truncate type-body text-muted-foreground";

/** What a query draws takes the room it is given, so what it says of a wait or a failure is centred. */
const FILLED = "flex flex-1 flex-col *:flex *:min-w-0 *:flex-1 *:flex-col";

/**
 * A page opened from a board, laid as the board is: its ground, the bar that names it and leads back,
 * the bar of what it does, then what it shows (`BoardColumns`). The page scrolls; on a computer the
 * bars and the panels stay.
 */
export function BoardPage({
  board,
  title,
  actions,
  children,
}: {
  board: { id: string; name: string };
  title: string;
  /** Small buttons, as the board's own bar holds. */
  actions?: ReactNode;
  children: ReactNode;
}) {
  const t = useTranslations("common");
  return (
    <div className={cn("flex min-h-dvh flex-col", BOARD_GROUND)}>
      <BoardBars
        named={
          <>
            <Hint label={t("backToBoard")} side="bottom">
              <Link
                href={{ pathname: "/boards/[boardId]", params: { boardId: board.id } }}
                transitionTypes={[...TRANSITION.back]}
                className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
              >
                <X aria-hidden />
              </Link>
            </Hint>
            <h1 className={BOARD_TITLE}>{title}</h1>
            <p className={BOARD_ABOUT}>{board.name}</p>
          </>
        }
        actions={actions}
      />
      <div className={cn(FILLED, "px-3 pb-3")}>{children}</div>
    </div>
  );
}

/** What a board's page shows, a panel at either side of it (`BoardSide`). */
export function BoardColumns({
  start,
  end,
  children,
}: {
  start?: ReactNode;
  /** Under what is shown until the window has the room beside it. */
  end?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-1 flex-col gap-3 md:flex-row">
      {start}
      <div className="flex min-w-0 flex-1 flex-col gap-3 xl:flex-row">
        <div
          className={cn(
            FILLED,
            "w-full max-w-5xl min-w-0 px-1 py-4 md:px-8",
            // The panel under it follows it, rather than the window's foot.
            end && "max-xl:flex-none",
          )}
        >
          {children}
        </div>
        {end}
      </div>
    </div>
  );
}

/**
 * One of its panels, drawn as those over the board (`BoardPanel`): as tall as what it holds, or as
 * the window (`tall`), then it scrolls. At the right, `wide` where it holds code.
 */
export function BoardSide({
  side = "start",
  tall = false,
  wide = false,
  className,
  ...props
}: ComponentProps<"section"> & { side?: "start" | "end"; tall?: boolean; wide?: boolean }) {
  return (
    <div
      data-tall={tall || undefined}
      className={cn(
        "flex flex-col overflow-hidden rounded-surface panel-surface",
        side === "end" ? "xl:board-side xl:ms-auto xl:w-80" : "md:board-side md:w-72",
        wide && "xl:w-96",
      )}
    >
      <section
        data-slot="board-panel"
        className={cn(
          "quiet-fields flex min-h-0 flex-col gap-4 overflow-y-auto overscroll-contain p-4",
          tall && "flex-1",
          className,
        )}
        {...props}
      />
    </div>
  );
}
