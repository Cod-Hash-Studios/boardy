import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * What a screen shows while it loads: the shape of what is coming, never a bar on a blank page.
 * Each skeleton here is drawn as its screen is laid, so nothing jumps as the data lands; the
 * product's mark over its track is the board's canvas alone (`modules/boards/.../board-loading`).
 * They are decorative: `Loading` says the wait once, for whoever does not see them.
 */
export function Loading({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div role="status" className={className}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

const Bar = ({ className }: { className?: string }) => (
  <Skeleton decorative className={cn("h-4", className)} />
);

/** A page's header: its title, its description under it. */
export function HeaderSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      <Bar className="h-6 w-48" />
      <Bar className="w-80 max-w-full" />
    </div>
  );
}

/** A project's home: its logo, its name and its figures, its actions, then its boards. */
export function ProjectSkeleton() {
  return (
    <div className="flex flex-col gap-(--spacing-section)">
      {/* The header's own space above and below, as the loaded page's `header` has it. */}
      <div className="flex flex-wrap items-center gap-3 pt-(--spacing-section)">
        <Skeleton decorative className="size-14 rounded-surface" />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <Bar className="h-7 w-56 max-w-full" />
          <Bar className="w-72 max-w-full" />
        </div>
        <Bar className="h-9 w-56 max-w-full" />
      </div>
      <BoardCardsSkeleton />
    </div>
  );
}

/** The boards of a project, as their grid lays them: a card's preview, its name, its line. */
export function BoardCardsSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 gap-x-(--spacing-form) gap-y-(--spacing-section) sm:grid-cols-2 xl:grid-cols-3">
      {Array.from({ length: count }, (_, at) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: identical stand-ins, never reordered.
        <div key={at} className="flex flex-col gap-3">
          <Skeleton decorative className="h-48 rounded-surface" />
          <div className="flex flex-col gap-2 px-1 pb-1">
            <Bar className="w-2/5" />
            <Bar className="h-3 w-3/5" />
          </div>
        </div>
      ))}
    </div>
  );
}

/** A group of settings: its title, then its rows, a label and its help beside a control. */
export function SettingsSkeleton({ rows = 3, groups = 1 }: { rows?: number; groups?: number }) {
  return (
    <div className="flex flex-col gap-(--spacing-section)">
      {Array.from({ length: groups }, (_, group) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: identical stand-ins, never reordered.
        <div key={group} className="flex flex-col gap-(--spacing-stack)">
          <Bar className="h-5 w-32" />
          <div className="flex flex-col gap-(--spacing-form) rounded-surface bg-card p-4">
            {Array.from({ length: rows }, (_, row) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: identical stand-ins, never reordered.
              <div key={row} className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <Bar className="w-32" />
                  <Bar className="h-3 w-64 max-w-full" />
                </div>
                <Bar className="h-9 w-48 max-w-full" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** A table of people: a header, then each row's avatar, name and address, its role, its menu. */
export function PeopleSkeleton({
  rows = 4,
  searched = true,
}: {
  rows?: number;
  /** A field to search them stands above the list. */
  searched?: boolean;
}) {
  return (
    <div className={cn("flex flex-col", searched && "gap-2")}>
      {searched ? <Bar className="h-9 w-full" /> : null}
      {Array.from({ length: rows }, (_, row) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: identical stand-ins, never reordered.
        <div key={row} className={cn("flex min-h-14 items-center gap-3", searched && "px-2")}>
          <Skeleton decorative className="size-9 shrink-0 rounded-full" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Bar className="w-40 max-w-full" />
            <Bar className="h-3 w-56 max-w-full" />
          </div>
          <Bar className="h-6 w-28 rounded-full max-md:hidden" />
          <Bar className="size-6" />
        </div>
      ))}
    </div>
  );
}

/** A list of entries, each a sentence over a smaller line: a log, a history, an inbox. */
export function EntriesSkeleton({ rows = 5, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-4", className)}>
      {Array.from({ length: rows }, (_, row) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: identical stand-ins, never reordered.
        <div key={row} className="flex flex-col gap-2">
          <Bar className={row % 2 === 0 ? "w-4/5" : "w-3/5"} />
          <Bar className="h-3 w-24" />
        </div>
      ))}
    </div>
  );
}

/** A short list of rows, each a mark beside its name: projects, boards, organizations, agents. */
export function RowsSkeleton({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      {Array.from({ length: rows }, (_, row) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: identical stand-ins, never reordered.
        <div key={row} className="flex items-center gap-3 py-1">
          <Skeleton decorative className="size-7 shrink-0 rounded-item" />
          <Bar className={row % 2 === 0 ? "w-2/5" : "w-3/5"} />
        </div>
      ))}
    </div>
  );
}
