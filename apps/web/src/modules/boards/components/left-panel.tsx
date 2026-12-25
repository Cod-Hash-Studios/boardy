"use client";

import { PanelLeftClose } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { BoardPanel } from "@/components/board-panel";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Hint } from "@/components/ui/tooltip";
import type { ElementPick } from "./layer-rows";
import { LayersTab, type PageLines } from "./layers-tab";
import type { PageElements } from "./page-elements";
import type { ElementEdits } from "./use-element-edits";

const PANEL = "flex min-h-0 flex-1 flex-col gap-3";
/** As wide as its word asks: at one width for all, the longest would touch its tab's edges. */
const TAB = "group-data-[variant=segment]/tabs-list:flex-auto";

export type LeftTab = "layers" | "components" | "tokens";

/** What a board is made of, over its left edge: its page's or a screen's layers, the parts, the tokens (BRD-55). */
export function LeftPanel({
  hidden,
  tab,
  onTab,
  onClose,
  components,
  tokens,
  edits,
  ...layers
}: {
  hidden: boolean;
  tab: LeftTab;
  onTab: (tab: LeftTab) => void;
  edits: ElementEdits;
  /** The screen whose layers show: the one selected, or the last that was. */
  screen: { id: string; path: string } | null;
  canEdit: boolean;
  pick: ElementPick | null;
  onPick: (pick: ElementPick | null) => void;
  elements: PageElements;
  onHover: (sha256: string, at: number | null) => void;
  lines: PageLines;
  onClose: () => void;
  /** The board's parts, as `design` lists them. */
  components: ReactNode;
  /** The project's tokens, theirs too, told whether their tab is the one open. */
  tokens: (shown: boolean) => ReactNode;
}) {
  const t = useTranslations("boards.board.layers");
  return (
    <BoardPanel
      side="start"
      hidden={hidden}
      aria-label={t("panel")}
      className="overflow-hidden p-3"
    >
      <Tabs
        value={tab}
        onValueChange={(next) => onTab(next as LeftTab)}
        className="min-h-0 flex-1 gap-3"
      >
        <div className="flex items-center gap-1">
          <TabsList variant="segment" className="min-w-0 flex-1">
            <TabsTrigger value="layers" className={TAB}>
              {t("title")}
            </TabsTrigger>
            <TabsTrigger value="components" className={TAB}>
              {t("components")}
            </TabsTrigger>
            <TabsTrigger value="tokens" className={TAB}>
              {t("tokens.title")}
            </TabsTrigger>
          </TabsList>
          <Hint label={t("close")} side="bottom">
            <Button variant="ghost" size="icon-sm" aria-label={t("close")} onClick={onClose}>
              <PanelLeftClose aria-hidden />
            </Button>
          </Hint>
        </div>
        <TabsContent value="layers" className={PANEL}>
          <LayersTab edits={edits} {...layers} />
        </TabsContent>
        <TabsContent value="components" className={PANEL}>
          {components}
        </TabsContent>
        {/* Kept while another tab shows: values typed and not saved yet stay. */}
        <TabsContent value="tokens" className={PANEL} keepMounted>
          {tokens(tab === "tokens")}
        </TabsContent>
      </Tabs>
    </BoardPanel>
  );
}
