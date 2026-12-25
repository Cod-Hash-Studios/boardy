"use client";

import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { BoardWindow } from "@/components/board-window";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { DesignPreview } from "./design-preview";

const SIDES = ["before", "after"] as const;

/** The lines taken as one screen would wear them, and that screen as it is: nothing written (DSG-20). */
export function SurveyEffect({
  board,
  screens,
  first,
  css,
  action,
  onClose,
}: {
  board: { id: string; name: string };
  /** The files of the screens read. */
  screens: readonly string[];
  /** The one opened: a line taken changes it. */
  first: string;
  css: string;
  /** What applies the lines, for who may. */
  action: ReactNode;
  onClose: () => void;
}) {
  const t = useTranslations("design.survey.effect");
  const [file, setFile] = useState(first);
  const [side, setSide] = useState<(typeof SIDES)[number]>("after");
  return (
    <BoardWindow
      title={t("title")}
      about={board.name}
      onClose={onClose}
      views={
        <ToggleGroup
          type="single"
          variant="segment"
          aria-label={t("side")}
          value={side}
          // One always shows: pressed again, it stays.
          onValueChange={(next) => setSide(SIDES.find((one) => one === next) ?? side)}
          className="w-56"
        >
          {SIDES.map((one) => (
            <ToggleGroupItem key={one} value={one}>
              {t(one)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      }
      actions={
        <>
          <Select<string> value={file} onValueChange={(next) => next && setFile(next)}>
            <SelectTrigger size="sm" aria-label={t("screen")} className="max-w-56 min-w-40">
              <SelectValue>{file}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {screens.map((one) => (
                <SelectItem key={one} value={one}>
                  {one}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {action}
        </>
      }
    >
      <section
        aria-label={t(side)}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: what scrolls is reached from the keyboard
        tabIndex={0}
        className="min-h-0 flex-1 overflow-y-auto px-3 pt-4 pb-3 outline-none focus-visible:focus-ring focus-visible:ring-ring"
      >
        {/* Both are laid, one over the other: a shade that moved shows as they are swapped. */}
        <div className="mx-auto grid max-w-6xl">
          {SIDES.map((one) => (
            <div
              key={`${one} ${file}`}
              className={cn("col-start-1 row-start-1 min-w-0", one !== side && "invisible")}
            >
              <DesignPreview boardId={board.id} file={file} css={one === "after" ? css : ""} />
            </div>
          ))}
        </div>
      </section>
    </BoardWindow>
  );
}
