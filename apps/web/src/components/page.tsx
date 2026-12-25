import type { ReactNode } from "react";

/**
 * A screen of the app: its one `main`, its `PageHeader` the bar across the
 * top, and its content by the room its context needs (`page-flow`,
 * `globals.css`): `wide` for a list or a table, whose columns fill the
 * width; `reading` for a form, a record or settings —
 * a line a person reads without losing it —, at the reading measure,
 * centred. A screen sets neither its own margin nor its own width.
 */
export function Page({
  width = "reading",
  children,
}: {
  width?: "reading" | "wide";
  children: ReactNode;
}) {
  return (
    <main data-width={width} className="page-flow w-full">
      {children}
    </main>
  );
}
