"use client";

import { MAX_ZOOM } from "@app/canvas/render/camera";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { useFormatter } from "@/hooks/use-formatter";
import { cn } from "@/lib/utils";
import { useBoardView } from "@/stores/board-view";
import { fitPage } from "./board-events";

/**
 * The zoom, as the engine last set or settled it; a click fits the whole page in view. One width at
 * every zoom, its widest value's, the camera's bound (`MAX_ZOOM`, « 3 000 % »), and tabular
 * figures, so the bar never slides under the cursor as one zooms. Before the page has a camera the
 * canvas has not drawn yet: the button keeps its place, unseen and unsaid, and no default says a
 * zoom the view is not at.
 */
export function Zoom({ pageId }: { pageId: string }) {
  const t = useTranslations("boards.board");
  const format = useFormatter();
  const zoom = useBoardView((state) => state.cameras[pageId]?.zoom);
  const percent = (of: number) => format.number(of, { style: "percent", maximumFractionDigits: 0 });
  // w-20 holds « 3 000 % » in the small button's type and padding, measured unclipped in a browser.
  const fixed = "w-20 justify-center tabular-nums";
  if (zoom === undefined)
    return (
      <Button
        data-board-zoom=""
        variant="ghost"
        size="sm"
        className={cn(fixed, "invisible")}
        aria-hidden
        disabled
        tabIndex={-1}
      >
        {percent(MAX_ZOOM)}
      </Button>
    );
  const value = percent(zoom);
  return (
    <Button
      data-board-zoom=""
      variant="ghost"
      size="sm"
      className={fixed}
      aria-label={`${t("zoom", { value })}. ${t("zoomFit")}`}
      onClick={fitPage}
    >
      {value}
    </Button>
  );
}
