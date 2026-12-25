"use client";

import { useRender } from "@base-ui/react/use-render";
import type * as React from "react";

/**
 * The layout primitives' `asChild` (the sidebar's, the breadcrumb's, the
 * badge's): their classes and attributes handed to their one child, its own
 * merged with them — classes joined, handlers both run, refs both set — by
 * Base UI's `useRender`, so a `Link` keeps being an `<a>`. The interactive
 * primitives take Base UI's `render` instead.
 */
export function Slot({
  children,
  ...props
}: React.HTMLAttributes<HTMLElement> & {
  children?: React.ReactNode;
  ref?: React.Ref<HTMLElement>;
}) {
  const { ref, ...rest } = props;
  return useRender({ render: children as React.ReactElement, props: rest, ref });
}
