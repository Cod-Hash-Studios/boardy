import type { ReactNode } from "react";

/** The auth pages' content, stacked in the middle of the page (`AuthShell`). */
export function AuthCard({ children }: { children: ReactNode }) {
  return <div className="flex w-full flex-col gap-6">{children}</div>;
}
