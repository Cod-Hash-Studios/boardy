"use client";

import type { CalendarDay } from "@app/types";
import { addDays } from "@app/utils/calendar";
import { useTranslations } from "next-intl";
import { buttonVariants } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";

export const STATS_PERIODS = [7, 30, 90] as const;

/** Each period ends where the shown window ends, a day only the API knows in its reporting zone. */
export function PeriodLinks({ shown }: { shown: { from: string; to: string } }) {
  const today = shown.to as CalendarDay;
  const t = useTranslations("stats.periods");
  return (
    <nav aria-label={t("label")} className="flex flex-wrap gap-2">
      {STATS_PERIODS.map((days) => {
        const from = addDays(today, -(days - 1));
        const current = shown.from === from && shown.to === today;
        return (
          <Link
            key={days}
            href={{ pathname: "/admin/stats", query: { from, to: today } }}
            aria-current={current ? "page" : undefined}
            className={buttonVariants({ variant: current ? "default" : "outline", size: "sm" })}
          >
            {t("days", { count: days })}
          </Link>
        );
      })}
    </nav>
  );
}
