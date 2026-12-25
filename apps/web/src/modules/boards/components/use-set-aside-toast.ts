"use client";

import type { PageChangesResultDTO } from "@app/types/modules/boards/dto";
import type { SkipReason } from "@app/types/modules/boards/enums";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { toast } from "@/components/ui/toast";
import { type Label, labelOf } from "../engine/history";
import type { PageSnapshot } from "../engine/page-store";

/** One sentence at a time, the newest. */
export const SET_ASIDE_TOAST = "board-set-aside";

type Skipped = PageChangesResultDTO["skipped"];

/**
 * The reasons that are another's work since my read. `bounds` has its own sentence, `exists` is my
 * own create already there, `held` the undo's own.
 */
const COUNTED: ReadonlySet<SkipReason> = new Set([
  "changed",
  "gone",
  "cycle",
  "too_deep",
  "other_page",
  "page_full",
]);

/**
 * What one answer set aside: each counted entry but those
 * a zone or a section set aside `changed` carried, which are its own change, folded into it by what
 * holds them on the page drawn.
 */
export function setAsideEntries(skipped: Skipped, snapshot: PageSnapshot): Skipped {
  const containers = new Set(
    skipped.filter((one) => one.reason === "changed").map((one) => one.id),
  );
  const holderOf = (id: string) =>
    snapshot.nodes.get(id)?.parentId ?? snapshot.screens.get(id)?.parentId ?? null;
  return skipped.filter((one) => {
    if (!COUNTED.has(one.reason)) return false;
    for (let at = holderOf(one.id); at; at = holderOf(at)) if (containers.has(at)) return false;
    return true;
  });
}

/**
 * BRD-29 to BRD-33: what was set aside, said in the undo's and the removal's toast. One thing by its
 * name, or its kind when it has none, as the undo names it: « Ta modification de « Panier » est mise
 * de côté : quelqu'un d'autre y a touché entre-temps. », worded so that nothing agrees with the
 * thing's gender. Several by their count and their kind: « 12 modifications mises de côté sur 5
 * écrans », « sur 5 éléments » for mixed kinds. Either carries « Voir », which selects them and fits the view
 * on them. Summed over every answer since my last gesture, so a kept batch and the one queued
 * behind it make one sentence; it stays until my next gesture, never on a timer. A step of an undo
 * skipped for another reason than `changed` is the undo's own sentence's (one skip, one sentence).
 */
export function useSetAsideToast(show: (ids: ReadonlySet<string>) => void) {
  const t = useTranslations("boards.board.setAside");
  const changes = useRef(0);
  const things = useRef(new Map<string, Label>());
  /** The zones and sections my own delete of was set aside: said as mine, blaming nobody. */
  const deletions = useRef(new Set<string>());
  const shown = useRef(show);
  useEffect(() => {
    shown.current = show;
  });
  // A lasting toast outlives no page: the board's page left, the sentence goes with it.
  useEffect(() => () => toast.dismiss(SET_ASIDE_TOAST), []);

  const say = () => {
    const labels = [...things.current.values()];
    const [one] = labels;
    if (!one) return;
    const count = changes.current;
    let text: string;
    if (labels.length === 1 && deletions.current.has(things.current.keys().next().value ?? "")) {
      const subject = one.name ? t("subject.named", { name: one.name }) : t(`subject.${one.kind}`);
      text = t("removed", { subject, kind: one.kind });
    } else if (labels.length === 1) {
      const subject = one.name ? t("subject.named", { name: one.name }) : t(`subject.${one.kind}`);
      text = t("one", { count, subject });
    } else {
      const kind = labels.every((label) => label.kind === one.kind) ? one.kind : "mixed";
      text = t("several", { count, things: t(`things.${kind}`, { count: labels.length }) });
    }
    const ids = new Set(things.current.keys());
    toast.info(text, {
      id: SET_ASIDE_TOAST,
      lasting: true,
      action: { label: t("show"), onClick: () => shown.current(ids) },
    });
  };

  return {
    answered: (
      skipped: Skipped,
      snapshot: PageSnapshot,
      undone: (id: string) => boolean,
      deleted: (id: string) => Label | undefined,
    ) => {
      const mine = skipped.filter((one) => one.reason === "changed" || !undone(one.id));
      const entries = setAsideEntries(mine, snapshot);
      if (entries.length === 0) return;
      changes.current += entries.length;
      for (const { id, reason } of entries) {
        const mine = reason === "changed" ? deleted(id) : undefined;
        if (mine) deletions.current.add(id);
        if (!things.current.has(id)) things.current.set(id, mine ?? labelOf(snapshot, id));
      }
      say();
    },
    gesture: () => {
      if (changes.current === 0) return;
      changes.current = 0;
      things.current.clear();
      deletions.current.clear();
      toast.dismiss(SET_ASIDE_TOAST);
    },
  };
}
