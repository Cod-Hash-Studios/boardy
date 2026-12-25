"use client";

import { TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Hint } from "@/components/ui/tooltip";

/**
 * The cut screen's mark on the phone's list, the kit's `Tooltip` on a ghost button the keyboard
 * reaches: loaded with the first screen that has one (`screen-warning-mark.tsx`), never with the
 * board's first load.
 */
export default function ScreenWarningTip({ sentence }: { sentence: string }) {
  return (
    <Hint label={sentence}>
      <Button variant="ghost" size="icon-xs" className="text-warning-text">
        <TriangleAlert aria-hidden className="size-3.5" />
      </Button>
    </Hint>
  );
}
