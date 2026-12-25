"use client";

import { MessageSquarePlus, PenLine, Play } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

/** What a person does with one screen of the board, from its bar or the board's menu (BRD-53). */
export interface ScreenActs {
  play: (screenId: string) => void;
  /** Absent for a board that takes no comment. */
  comment: (() => void) | undefined;
  rename: (screenId: string) => void;
}

/** The actions of the one screen selected, where the properties panel stands for the rest. */
export function ScreenActions({ screenId, acts }: { screenId: string; acts: ScreenActs }) {
  const t = useTranslations("boards.board.screenActions");
  return (
    <section
      aria-label={t("label")}
      className="absolute end-3 top-17 flex gap-1 rounded-surface board-surface p-1 duration-(--duration-fast) ease-out animate-in fade-in-0 slide-in-from-right-2"
    >
      <Button variant="ghost" size="sm" onClick={() => acts.play(screenId)}>
        <Play aria-hidden />
        {t("play")}
      </Button>
      {acts.comment ? (
        <Button variant="ghost" size="sm" onClick={acts.comment}>
          <MessageSquarePlus aria-hidden />
          {t("comment")}
        </Button>
      ) : null}
      <Button variant="ghost" size="sm" onClick={() => acts.rename(screenId)}>
        <PenLine aria-hidden />
        {t("rename")}
      </Button>
    </section>
  );
}
