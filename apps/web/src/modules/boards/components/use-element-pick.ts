"use client";

import { useScreenTree } from "@app/data/modules/screens/hooks";
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import type { BoardControls } from "../canvas/board-controls";
import { type PageSteps, samePlaces } from "./element-steps";
import { type ElementPick, pathTo } from "./layer-rows";
import { isSelection, type PageElements, type PageSelection } from "./page-elements";

/**
 * The elements picked, one choice wherever it is made (BRD-55): in the layers, whose page outlines
 * them, or pressed in the page, whose lines are then the ones picked. `screen`: the one the layers are
 * of, seen or not (`isLayered`), an element with no panel being set by its handles on the board
 * (BRD-67). The page's word selects a line and no more: a change comes from the person's own gesture.
 */
export function useElementPick(
  boardId: string,
  {
    engine,
    elements,
    steps,
    screen,
    isLayered,
  }: {
    engine: Pick<BoardControls, "pickElements"> | null;
    elements: PageElements;
    steps: PageSteps;
    screen: { id: string; path: string } | null;
    isLayered: boolean;
  },
) {
  const [pick, setPick] = useState<ElementPick | null>(null);
  const pressed = useSyncExternalStore(
    elements.subscribe,
    () => (screen ? elements.selectionIn(screen.id) : undefined),
    () => undefined,
  );
  const isRead = isLayered || !!pressed?.at.length;
  const tree = useScreenTree(boardId, (isRead && screen?.path) || null).data;
  if (pick && tree && pick.screenId === screen?.id && pick.sha256 === tree.sha256) {
    // By its kind and words an element is found in the next version: those its file has, not those
    // it was given.
    const nodes = pick.nodes.map((node) => pathTo(tree.nodes, node.at).at(-1) ?? node);
    const isSaid = ({ kind, words }: ElementPick["nodes"][0], i: number) =>
      kind === pick.nodes[i]?.kind && words === pick.nodes[i]?.words;
    if (!nodes.every(isSaid)) setPick({ ...pick, nodes });
  }
  const now = useRef(pick);
  useEffect(() => {
    now.current = pick;
  }, [pick]);
  /** How many times the person picked others: a change that lands picks over none of these. */
  const hands = useRef(0);
  /** How many times they typed: one made to others picks over none of these either. */
  const typed = useRef(0);
  const byHand = (next: ElementPick | null) => {
    const last = now.current;
    if (last?.screenId !== next?.screenId || !samePlaces(last?.nodes ?? [], next?.nodes ?? []))
      hands.current += 1;
  };
  /**
   * The page's last word. `was`: the last one picked, when it only says it again of its file's next
   * versions. `isDue`: a press not picked yet, the layers read in another version.
   */
  const heard = useRef<{
    in?: string;
    word?: PageSelection;
    was?: PageSelection;
    isDue?: boolean;
  }>({});
  const hear = useEffectEvent(() => {
    const places = pick?.nodes.map((node) => node.at) ?? [];
    const isPicked = (one: PageSelection | undefined) =>
      !!one &&
      pick?.screenId === screen?.id &&
      steps.isAlike(pick?.sha256 ?? "", one.sha256) &&
      isSelection(one, one.sha256, places);
    const { in: where, word } = heard.current;
    if (pressed !== word) {
      const isAgain = where === screen?.id && word?.at.length && word.sha256 !== pressed?.sha256;
      heard.current = isAgain
        ? { ...heard.current, word: pressed, was: isPicked(word) ? word : heard.current.was }
        : { in: screen?.id, word: pressed, isDue: true };
    }
    if (!screen || !pressed) return;
    const { was, isDue } = heard.current;
    const { sha256, at } = pressed;
    if (isPicked(pressed)) {
      heard.current.isDue = false;
      return;
    }
    // Others were picked since, which the board tells it next.
    if (!isDue && !isPicked(was)) return;
    if (at.length === 0) {
      // One the page let go of in the version picked: a page still at the one before says nothing.
      if (was || pick?.screenId !== screen.id || pick.sha256 !== sha256) return;
      byHand(null);
      return setPick(null);
    }
    if (tree?.sha256 !== sha256) return;
    const nodes = at.flatMap((place) => pathTo(tree.nodes, place).at(-1) ?? []);
    // One the layers have no line for: none is picked rather than another than the one pressed.
    const next = nodes.length === at.length ? { screenId: screen.id, sha256, nodes } : null;
    if (isDue) byHand(next);
    heard.current.isDue = false;
    setPick(next);
  });
  useEffect(() => {
    void pressed;
    void tree;
    hear();
  }, [pressed, tree]);
  useEffect(() => {
    void engine;
    return () => elements.clear();
  }, [engine, elements]);

  /** Picked, and outlined by the page of their screen. */
  const show = (next: ElementPick | null) => {
    const { screenId, sha256 } = next ?? now.current ?? {};
    now.current = next;
    setPick(next);
    if (!screenId || !sha256) return;
    const at = next?.nodes.map((node) => node.at) ?? [];
    if (!isSelection(elements.selectionIn(screenId), sha256, at))
      engine?.pickElements(screenId, sha256, at);
  };

  return {
    pick,
    /** From a panel. */
    choose: (next: ElementPick | null) => {
      heard.current.isDue = false;
      byHand(next);
      show(next);
    },
    /** Something is typed for those `shown`, the ones picked as the panel's file has them. */
    hold: (shown: ElementPick) => {
      heard.current.isDue = false;
      typed.current += 1;
      if (!pick || steps.isAlike(pick.sha256, shown.sha256)) return;
      now.current = shown;
      setPick(shown);
    },
    /**
     * Called as a change is asked for, then with the elements it left, and those it was made to: the
     * first are picked, unless the person picked others meanwhile, or typed in others than those
     * changed, which stay so, read in the version it left.
     */
    landing: () => {
      const [asked, before] = [hands.current, typed.current];
      return (left: ElementPick, changed: ElementPick["nodes"]) => {
        const last = now.current;
        const isTheirs = typed.current === before || samePlaces(last?.nodes ?? [], changed);
        if (hands.current === asked && isTheirs) show(left.nodes.length > 0 ? left : null);
        else if (last?.screenId === left.screenId && steps.isAlike(last.sha256, left.sha256))
          show({ ...last, sha256: left.sha256 });
      };
    },
  };
}
