"use client";

import { useTranslations } from "next-intl";
import { type MouseEvent, type ReactNode, useState } from "react";
import { useLeaveGuard } from "@/components/unsaved-changes";
import { loadable } from "@/lib/loadable";

/**
 * The question before leaving a failed save, loaded with the board: drawn closed from the start,
 * so a person offline who leaves is asked at once, never once the network is back.
 */
export const LeaveQuestion = loadable(() =>
  import("@/components/confirm-dialog").then((m) => m.ConfirmDialog),
);

/** The ways out of a board, each asking first for what leaving it would lose. */
export function useBoardLeave(): {
  /** A save kept after a failure (BRD-10): leaving the page asks first, since it would discard it. */
  onKept: (isKept: boolean) => void;
  /** Leaves the page shown. */
  leavePage: (go: () => void) => void;
  /** Leaves what a panel holds typed and not saved. */
  leaveTyped: (go: () => void) => void;
  /** Leaves the board, both asked about. */
  leave: (go: () => void) => void;
  /** Leaves the board by a link, which goes by itself when nothing is to be asked. */
  leaveBy: (event: MouseEvent, go: () => void) => void;
  question: ReactNode;
} {
  const t = useTranslations("boards.board.leave");
  const [isKept, setKept] = useState(false);
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const leaveTyped = useLeaveGuard();
  const leavePage = (go: () => void) => (isKept ? setLeaving(() => go) : go());
  return {
    onKept: setKept,
    leavePage,
    leaveTyped,
    leave: (go) => leaveTyped(() => leavePage(go)),
    leaveBy: (event, go) => {
      // Held already for what a panel holds.
      if (!isKept || event.defaultPrevented) return;
      event.preventDefault();
      setLeaving(() => go);
    },
    question: (
      <LeaveQuestion
        open={leaving !== null}
        onOpenChange={(open) => {
          if (!open) setLeaving(null);
        }}
        title={t("title")}
        description={t("description")}
        confirmLabel={t("confirm")}
        destructive
        finalFocus={() => true}
        onConfirm={() => {
          const go = leaving;
          setLeaving(null);
          go?.();
        }}
      />
    ),
  };
}
