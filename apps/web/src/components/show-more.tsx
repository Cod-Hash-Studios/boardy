"use client";

import type { InfiniteQueryObserverBaseResult } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { LiveRegion } from "@/components/live-region";
import { Button } from "@/components/ui/button";

/**
 * "Show more" for a cursor-paged list, plus a polite status with the row count for screen readers.
 * The button leaves after the last page, so render it inside the list's `useRemovalFocus()` region.
 */
export function ShowMore({
  query,
  status,
  className,
}: {
  query: Pick<
    InfiniteQueryObserverBaseResult<unknown, unknown>,
    "hasNextPage" | "isFetchingNextPage" | "fetchNextPage"
  >;
  /** "12 invoices shown". */
  status: string;
  className?: string;
}) {
  const t = useTranslations("common.ui");
  return (
    <>
      <LiveRegion className="sr-only">{status}</LiveRegion>
      {query.hasNextPage && (
        <Button
          variant="outline"
          className={className}
          pending={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage()}
        >
          {t("showMore")}
        </Button>
      )}
    </>
  );
}
