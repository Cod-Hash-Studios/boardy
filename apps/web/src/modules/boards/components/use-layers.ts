"use client";

import { useScreenTree } from "@app/data/modules/screens/hooks";
import type { ScreenTreeDTO, ScreenTreeNodeDTO } from "@app/types/modules/screens/dto";
import type { ScreenEdit } from "@app/types/modules/screens/inputs";
import { useTranslations } from "next-intl";
import { type ElementPick, followed, landsAt, moveTo, type Where } from "./layer-rows";
import type { ElementEdits } from "./use-element-edits";

/**
 * A screen's elements as the layers show them, those picked, and what a person does to one (BRD-55,
 * BRD-56). A change is read against the tree it began in, `read`, the one shown unless told: a file
 * written since refuses it, and the tree is read again.
 */
export function useLayers(
  screen: { id: string; path: string } | null,
  {
    pick,
    onPick,
    onHover,
    edits,
  }: {
    pick: ElementPick | null;
    onPick: (pick: ElementPick | null) => void;
    onHover: (sha256: string, at: number | null) => void;
    edits: ElementEdits;
  },
) {
  const t = useTranslations("boards.board.layers");
  const kinds = useTranslations("common.element");
  const query = useScreenTree(edits.boardId, screen?.path ?? null);
  const tree: ScreenTreeDTO | undefined = query.data;

  const picked = pick && tree && pick.screenId === screen?.id ? followed(pick, tree) : [];
  const said = ({ at, kind, words }: ScreenTreeNodeDTO) => ({ at, kind, words });
  const choose = (nodes: ElementPick["nodes"]) =>
    onPick(
      screen && tree && nodes.length > 0
        ? {
            screenId: screen.id,
            sha256: tree.sha256,
            nodes: nodes.map(({ at, kind, words }) => ({ at, kind, words })),
          }
        : null,
    );

  /** `at`: where the element is once the change is written. */
  const change = (
    node: ScreenTreeNodeDTO,
    edit: ScreenEdit,
    done: string,
    { at = node.at, read = tree?.sha256 }: { at?: number; read?: string | undefined } = {},
  ) => {
    // A move goes by the places shown, which another change on its way may leave: the others queue.
    if (!read || !screen || (edit.kind === "move" && edits.pending)) return;
    void edits.send(
      { screenId: screen.id, sha256: read, nodes: [said(node)] },
      screen.path,
      [edit],
      { said: done, ...(at === node.at ? {} : { after: [{ ...said(node), at }] }) },
    );
  };

  const nameOf = (node: ScreenTreeNodeDTO) => node.words || kinds(node.kind);
  return {
    query,
    picked,
    pending: edits.pending,
    choose,
    hover: (node: ScreenTreeNodeDTO | null) => {
      if (tree) onHover(tree.sha256, node?.at ?? null);
    },
    nameOf,
    rename: (node: ScreenTreeNodeDTO, typed: string, read: string) => {
      const name = typed.trim() || null;
      const was = node.named ? node.words : null;
      if (name === was || (name === node.words && !node.named)) return;
      change(
        node,
        { kind: "name", at: node.at, name },
        name ? t("said.named", { name }) : t("said.unnamed"),
        { read },
      );
    },
    hide: (node: ScreenTreeNodeDTO) => {
      const hidden = !node.hidden;
      change(
        node,
        { kind: "hide", at: node.at, hidden },
        t(hidden ? "said.hidden" : "said.shown", { name: nameOf(node) }),
      );
    },
    lock: (node: ScreenTreeNodeDTO) => {
      const locked = !node.locked;
      change(
        node,
        { kind: "lock", at: node.at, locked },
        t(locked ? "said.locked" : "said.unlocked", { name: nameOf(node) }),
      );
    },
    move: (node: ScreenTreeNodeDTO, target: ScreenTreeNodeDTO, where: Where, read?: string) => {
      const move = moveTo(node.at, target, where);
      const beside = target.children.find((one) => one.at === move.to) ?? target;
      const at = landsAt(move, node, beside.file?.size ?? 1);
      change(node, move, t("said.moved", { name: nameOf(node) }), { at, read });
    },
  };
}

export type Layers = ReturnType<typeof useLayers>;
