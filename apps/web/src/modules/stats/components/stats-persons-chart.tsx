"use client";

import { useTranslations } from "next-intl";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { type ChartConfig, ChartContainer } from "@/components/ui/chart";

/**
 * Hidden from assistive technology, because the table under it holds the same figures.
 * Visitors get no chart, so no bar's height can reveal a count under five.
 */
export function PersonsChart({
  stages,
}: {
  stages: { key: string; label: string; current: number; previous: number }[];
}) {
  const t = useTranslations("stats.chart");
  const config: ChartConfig = {
    current: { label: t("current"), color: "var(--primary)" },
    previous: { label: t("previous"), color: "var(--muted-foreground)" },
  };
  return (
    <div aria-hidden className="flex flex-col gap-2">
      <ChartContainer config={config} className="max-h-64 w-full">
        <BarChart data={stages} accessibilityLayer={false}>
          <CartesianGrid vertical={false} />
          <XAxis dataKey="label" tickLine={false} axisLine={false} />
          <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={32} />
          <Bar dataKey="current" fill="var(--color-current)" isAnimationActive={false} />
          <Bar dataKey="previous" fill="var(--color-previous)" isAnimationActive={false} />
        </BarChart>
      </ChartContainer>
      <ul className="flex flex-wrap gap-4 type-caption text-muted-foreground">
        {(["current", "previous"] as const).map((key) => (
          <li key={key} className="flex items-center gap-2">
            <span className="size-3 rounded-item" style={{ background: config[key]?.color }} />
            {config[key]?.label}
          </li>
        ))}
      </ul>
    </div>
  );
}
