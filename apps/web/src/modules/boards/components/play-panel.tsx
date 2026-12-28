"use client";

import type { LiveRoom } from "@app/data/modules/live/hooks";
import { Play } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, useSyncExternalStore } from "react";
import {
  BottomSheet,
  BottomSheetContent,
  BottomSheetHeader,
  BottomSheetTitle,
  BottomSheetTrigger,
} from "@/components/ui/bottom-sheet";
import { buttonVariants } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { PlayChoices, type PlayWay } from "./play-choices";

interface PanelProps {
  boardId: string;
  pageId: string;
  /** The screen selected on the board, if any. */
  selected: string | null;
  room: LiveRoom | null;
  ways: readonly PlayWay[];
}

const nobody = () => () => {};
const NO_ONE: ReturnType<LiveRoom["people"]> = [];
const none = () => NO_ONE;

/** Play, on a board: it opens the page's prototypes, which grow from it and go back to it (PRO-26). */
export function PlayPanel({ room, ways, ...choices }: PanelProps) {
  const t = useTranslations("boards.play");
  const [open, setOpen] = useState(false);
  const people = useSyncExternalStore(room?.subscribe ?? nobody, room?.people ?? none, none);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className={cn(buttonVariants({ size: "sm" }), "rounded-full")}>
        <Play aria-hidden />
        {t("open")}
      </PopoverTrigger>
      <PopoverContent
        align="center"
        sideOffset={20}
        className="play-panel rounded-window panel-surface p-5 data-open:zoom-in-50 data-closed:zoom-out-75"
      >
        <PopoverTitle className="sr-only">{t("choices.label")}</PopoverTitle>
        <PlayChoices {...choices} people={people} ways={closing(ways, () => setOpen(false))} />
      </PopoverContent>
    </Popover>
  );
}

/** The same on a phone, from a sheet. */
export function PlaySheet({
  ways,
  className,
  ...choices
}: Omit<PanelProps, "room"> & { className?: string }) {
  const t = useTranslations("boards.play");
  const [open, setOpen] = useState(false);
  return (
    <BottomSheet open={open} onOpenChange={setOpen}>
      <BottomSheetTrigger className={className}>
        <Play aria-hidden />
        {t("open")}
      </BottomSheetTrigger>
      <BottomSheetContent>
        <BottomSheetHeader>
          <BottomSheetTitle>{t("choices.label")}</BottomSheetTitle>
        </BottomSheetHeader>
        <PlayChoices {...choices} people={NO_ONE} ways={closing(ways, () => setOpen(false))} />
      </BottomSheetContent>
    </BottomSheet>
  );
}

const closing = (ways: readonly PlayWay[], close: () => void): PlayWay[] =>
  ways.map((way) => ({
    ...way,
    run: (id) => {
      close();
      way.run(id);
    },
  }));
