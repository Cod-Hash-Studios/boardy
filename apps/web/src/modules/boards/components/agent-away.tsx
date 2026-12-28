"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

/** An agent writes where the person is not looking (BRD-74): offered to be followed, never taken there. */
export function AgentAway({ onFollow }: { onFollow: () => void }) {
  const t = useTranslations("boards.board.agentAway");
  return (
    <div className="pointer-events-none absolute inset-x-3 top-17 flex justify-center">
      <div
        role="status"
        className="pointer-events-auto flex min-h-11 items-center gap-3 rounded-surface board-surface py-1 ps-4 pe-2 duration-(--duration-base) ease-out animate-in fade-in-0 slide-in-from-top-2"
      >
        <span className="type-body">{t("text")}</span>
        <Button variant="secondary" size="sm" onClick={onFollow}>
          {t("follow")}
        </Button>
      </div>
    </div>
  );
}
