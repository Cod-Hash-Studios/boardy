"use client";

import type { ComponentProps, CSSProperties, ReactNode } from "react";
import { ResponsiveContainer } from "recharts";
import { cn } from "@/lib/utils";

/**
 * shadcn's chart container only. The tooltip and legend stay in the registry until a screen needs them.
 * Series colours are `--color-<key>` on the container's `style`, not upstream's `<style>` element.
 * The grid uses `--border`, since the facts refuse upstream's half-opacity class.
 */

/** `color` is a token, such as `var(--primary)`. */
export type ChartConfig = Record<string, { label?: ReactNode; color: string }>;

const INITIAL_DIMENSION = { width: 320, height: 200 } as const;

function ChartContainer({
  className,
  children,
  config,
  style,
  initialDimension = INITIAL_DIMENSION,
  ...props
}: ComponentProps<"div"> & {
  config: ChartConfig;
  children: ComponentProps<typeof ResponsiveContainer>["children"];
  initialDimension?: { width: number; height: number };
}) {
  const colors = Object.fromEntries(
    Object.entries(config).map(([key, { color }]) => [`--color-${key}`, color]),
  ) as CSSProperties;
  return (
    <div
      data-slot="chart"
      style={{ ...colors, ...style }}
      className={cn(
        "flex aspect-video justify-center type-caption [&_.recharts-cartesian-axis-tick_text]:fill-muted-foreground [&_.recharts-cartesian-grid_line[stroke='#ccc']]:stroke-border [&_.recharts-layer]:outline-hidden [&_.recharts-surface]:outline-hidden",
        className,
      )}
      {...props}
    >
      <ResponsiveContainer initialDimension={initialDimension}>{children}</ResponsiveContainer>
    </div>
  );
}

export { ChartContainer };
