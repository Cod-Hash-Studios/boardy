"use client";

import { type PagedRead, type QueryRead, statesOf } from "@app/data/hooks/read";
import type { LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Loading } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { useRemovalFocus } from "@/hooks/use-removal-focus";
import { cn } from "@/lib/utils";

/**
 * Every state of a query-reading screen: a skeleton, an alert with Retry, an empty state, or `children`.
 * The alert stands where an empty state would, or on one line where one line loads (`line`).
 * Data on screen stays when a background refetch fails, unless what it says is `gone`. The region
 * keeps the focus when Retry leaves.
 * Only this file and the import registry's exceptions call `statesOf()`.
 */
export function QueryState<T>({
  query,
  skeleton,
  line = false,
  error,
  empty,
  gone,
  retries = () => true,
  children,
}: {
  query: QueryRead<T> | PagedRead<T>;
  /** The shape of what loads: a skeleton drawn as the screen is laid, or a block's `h-64 w-full`. */
  skeleton: string | ReactNode;
  /** What loads is a line among a form's or a panel's own: so is its failure. */
  line?: boolean;
  /** `null` where the screen says this failure elsewhere, for the same read shown twice. */
  error: string | ((error: unknown) => string) | null;
  empty?: { when: (data: T) => boolean } & Nothing;
  /** What was read is there no more: said in the place of what is on screen, which no longer holds. */
  gone?: { when: (error: unknown) => boolean; shown: ReactNode };
  /** A request the API refused as written cannot be mended by reading again. */
  retries?: (error: unknown) => boolean;
  children: (data: T) => ReactNode;
}) {
  const t = useTranslations("common");
  const region = useRemovalFocus();
  const read = statesOf(query);
  const { data } = read;

  let content: ReactNode;
  if (gone && read.isError && gone.when(read.error)) {
    content = gone.shown;
  } else if (data !== undefined) {
    content = empty?.when(data) ? <NothingToShow {...empty} /> : children(data);
  } else if (read.isError) {
    content =
      error === null ? null : (
        <div
          role="alert"
          className={cn(
            "flex min-w-0",
            line
              ? "flex-wrap items-center gap-x-4 gap-y-2"
              : "flex-1 flex-col items-center justify-center gap-(--spacing-form) px-(--spacing-card) py-10 text-center text-balance",
          )}
        >
          <p className={cn("type-body", line ? "text-destructive-text" : "max-w-xs")}>
            {typeof error === "string" ? error : error(read.error)}
          </p>
          {retries(read.error) ? (
            <Button
              variant="outline"
              size="sm"
              pending={read.isFetching}
              onClick={() => void read.refetch()}
            >
              {t("retry")}
            </Button>
          ) : null}
        </div>
      );
  } else {
    content =
      typeof skeleton === "string" ? (
        <Skeleton className={skeleton} label={t("loading")} />
      ) : (
        <Loading label={t("loading")}>{skeleton}</Loading>
      );
  }

  return <div {...region}>{content}</div>;
}

interface Nothing {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}

/**
 * Every empty state of the app, of a list, a table or a panel, also for rows its filters leave
 * out: its icon in a soft pill, a title, one line saying what will appear, and the one action
 * that fills it when the screen has one.
 */
export function NothingToShow({ icon: Icon, title, description, action, className }: Nothing) {
  return (
    <Empty className={className}>
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Icon />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      {action ? <EmptyContent>{action}</EmptyContent> : null}
    </Empty>
  );
}
