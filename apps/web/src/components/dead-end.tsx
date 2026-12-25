import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Logo } from "./logo";

/**
 * Where the way stops: an address with nothing behind it, a link taken back, a page that failed.
 * It says what happened in one line, then the one way on. The mark stands over it where no shell does.
 */
export function DeadEnd({
  title,
  description,
  shell = false,
  children,
}: {
  title: string;
  description: string;
  /** The app's shell is around it, its mark with it. */
  shell?: boolean;
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        "mx-auto flex max-w-md flex-col items-center justify-center gap-(--spacing-section) px-(--spacing-page) py-10 text-center text-balance",
        shell ? "min-h-96" : "min-h-dvh",
      )}
    >
      {shell ? null : <Logo name={false} markClassName="size-10" />}
      <div className="flex flex-col gap-2">
        <h1 className="type-title">{title}</h1>
        <p className="type-body text-muted-foreground">{description}</p>
      </div>
      {children}
    </div>
  );
}
