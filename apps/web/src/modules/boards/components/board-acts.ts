"use client";

import {
  ArrowDown,
  ArrowUp,
  BringToFront,
  FileCode,
  FileOutput,
  Group,
  Lock,
  LockOpen,
  type LucideIcon,
  Maximize,
  MessageSquarePlus,
  PenLine,
  Play,
  SendToBack,
  Trash2,
  Ungroup,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useSyncExternalStore } from "react";
import { useFailure } from "@/components/page-banner";
import { toast } from "@/components/ui/toast";
import type { BoardControls } from "../canvas/board-controls";
import { ACT_SHORTCUTS, isMac, written } from "../engine/keys";
import type { ScreenActs } from "./screen-actions";

/**
 * What is done on a board, named once: a bar, a menu and the palette (BRD-63) each show the acts
 * they are given, so none keeps a list, a name or a key of its own.
 */
export interface BoardAct {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Its shortcut as this platform writes it (`written()`). */
  keys?: string | undefined;
  destructive?: boolean;
  run: () => void;
}

/** One that asks among which: a page to send to. Each is an act of its own, under a name of its own. */
export interface BoardChoice extends Omit<BoardAct, "run"> {
  among: readonly { name: string; act: BoardAct }[];
}

/** The board's other pages, and how what is selected is sent to one (BRD-72). */
export interface PageSends {
  pages: readonly { id: string; name: string }[];
  toPage: (ids: readonly string[], page: { id: string; name: string }) => void;
}

export type ActedOn = Pick<
  BoardControls,
  | "page"
  | "restack"
  | "group"
  | "ungroup"
  | "lock"
  | "unlockAll"
  | "remove"
  | "anyLocked"
  | "fit"
  | "svgOf"
>;

/**
 * The acts on what `ids` name (BRD-52), by groups: one screen's own (BRD-53); for objects, their
 * group, their order among the others, their copy as SVG, the page they go to (BRD-72), their lock
 * and their removal; on nothing, the page's. `sends`: none where nobody arranges.
 */
export function useActsOn(
  engine: ActedOn,
  screenActs: ScreenActs,
  sends: PageSends | null,
): (ids: readonly string[]) => (BoardAct | BoardChoice)[][] {
  const t = useTranslations("boards.board");
  const snapshot = useSyncExternalStore(engine.page.subscribe, engine.page.read, engine.page.read);
  const fail = useFailure();
  const mac = isMac();
  const keysOf = (id: keyof typeof ACT_SHORTCUTS) => written(ACT_SHORTCUTS[id], mac);

  const copySvg = (ids: readonly string[]) => {
    const words = engine.svgOf(ids).then((svg) => {
      if (svg === null) throw new Error("Nothing to copy");
      return new Blob([svg], { type: "text/plain" });
    });
    // Given at once and filled later: a browser lets a press write, not what comes after it.
    navigator.clipboard.write([new ClipboardItem({ "text/plain": words })]).then(
      () => toast.success(t("objectMenu.copySvgDone")),
      () => fail(t("objectMenu.copySvgRefused")),
    );
  };

  const page = (): BoardAct[] => {
    const fit: BoardAct = {
      id: "fit",
      label: t("zoomFit"),
      icon: Maximize,
      keys: keysOf("fit"),
      run: () => engine.fit(),
    };
    if (!engine.anyLocked) return [fit];
    const unlock = { id: "unlockAll", label: t("objectMenu.unlockAll"), icon: LockOpen };
    return [fit, { ...unlock, run: () => engine.unlockAll() }];
  };

  const toPage = (ids: readonly string[]): BoardChoice[] => {
    if (!sends || sends.pages.length === 0) return [];
    const among = sends.pages.map((page) => ({
      name: page.name,
      act: {
        id: `toPage-${page.id}`,
        label: t("sent.toPageNamed", { page: page.name }),
        icon: FileOutput,
        run: () => sends.toPage(ids, page),
      },
    }));
    return [{ id: "toPage", label: t("sent.toPage"), icon: FileOutput, among }];
  };

  const screen = (id: string): (BoardAct | BoardChoice)[] => {
    const { play, comment, rename } = screenActs;
    const acts: (BoardAct | BoardChoice)[] = [
      { id: "play", label: t("screenActions.play"), icon: Play, run: () => play(id) },
    ];
    if (comment)
      acts.push({
        id: "comment",
        label: t("screenActions.comment"),
        icon: MessageSquarePlus,
        run: comment,
      });
    acts.push(
      { id: "rename", label: t("screenActions.rename"), icon: PenLine, run: () => rename(id) },
      {
        id: "fitSelection",
        label: t("screenActions.fit"),
        icon: Maximize,
        keys: keysOf("fitSelection"),
        run: () => engine.fit(new Set([id])),
      },
      ...toPage([id]),
    );
    return acts;
  };

  const objects = (ids: readonly string[]): (BoardAct | BoardChoice)[][] => {
    const act = (
      id: Exclude<keyof typeof ACT_SHORTCUTS, "fit" | "fitSelection" | "library" | "palette">,
      icon: LucideIcon,
      run: () => void,
    ): BoardAct => ({
      id,
      label: t(`objectMenu.${id}`),
      icon,
      keys: keysOf(id),
      run,
    });
    const isGrouped = ids.some((id) => snapshot.nodes.get(id)?.object?.group);
    return [
      [
        ...(ids.length > 1 ? [act("group", Group, () => engine.group(ids))] : []),
        ...(isGrouped ? [act("ungroup", Ungroup, () => engine.ungroup(ids))] : []),
      ],
      [
        act("front", BringToFront, () => engine.restack(ids, "front")),
        act("forward", ArrowUp, () => engine.restack(ids, "forward")),
        act("backward", ArrowDown, () => engine.restack(ids, "backward")),
        act("back", SendToBack, () => engine.restack(ids, "back")),
      ],
      [
        { id: "copySvg", label: t("objectMenu.copySvg"), icon: FileCode, run: () => copySvg(ids) },
        ...toPage(ids),
        act("lock", Lock, () => engine.lock(ids, true)),
        { ...act("remove", Trash2, () => engine.remove(ids)), destructive: true },
      ],
    ];
  };

  return (ids) => {
    const [only] = ids;
    if (!only) return [page()];
    // One screen alone: among objects, a screen selected too, the acts are the objects'.
    if (ids.length === 1 && snapshot.screens.has(only)) return [screen(only)];
    return objects(ids).filter((group) => group.length > 0);
  };
}
