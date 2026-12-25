import type { ReactNode } from "react";

/** The auth pages' content, stacked on the page's own ground beside the board (`AuthShell`). */
export function AuthCard({ children }: { children: ReactNode }) {
  return <div className="flex w-full flex-col gap-6">{children}</div>;
}
