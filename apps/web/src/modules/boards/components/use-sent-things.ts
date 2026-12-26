"use client";

import { ApiRequestError, isFinal } from "@app/data/api-client";
import { useSendThings } from "@app/data/modules/boards/hooks";
import type { BoardDTO } from "@app/types/modules/boards/dto";
import { BOARD_LIMITS } from "@app/types/modules/boards/limits";
import { useTranslations } from "next-intl";
import { toast } from "@/components/ui/toast";
import { useFormatter } from "@/hooks/use-formatter";
import { useOutcome } from "@/hooks/use-outcome";
import { wireFacet } from "../api-page-store";
import type { BoardControls } from "../canvas/board-controls";
import type { Placed, Sending } from "../canvas/sending";
import { historyOf, READ_WAIT_MS } from "../engine/history";
import type { PageSnapshot } from "../engine/page-store";
import type { PageSteps, SentStep, TakeBack } from "./element-steps";
import { UNDO_TOAST } from "./use-undo-toast";

/** What answers that a thing is no longer where this tab left it, or that its place there is gone. */
const CHANGED: ReadonlySet<string> = new Set([
  "THINGS_CHANGED",
  "NODE_NOT_FOUND",
  "PAGE_NOT_FOUND",
  "NODE_PARENT_ON_OTHER_PAGE",
  "NODE_PARENT_INVALID",
  "SECTION_TOO_DEEP",
]);
const isChanged = (error: unknown) =>
  error instanceof ApiRequestError && CHANGED.has(error.code ?? "");

const thingOf = (page: PageSnapshot, id: string) => page.nodes.get(id) ?? page.screens.get(id);

/** Whether a thing is on a page where it was left, to the unit: the database rounds. */
function stands({ id, parentId, x, y }: Placed, page: PageSnapshot): boolean {
  const thing = thingOf(page, id);
  if (!thing || thing.parentId !== parentId) return false;
  return Math.abs(thing.x - x) < 1 && Math.abs(thing.y - y) < 1;
}

/**
 * Things sent to another page of the board (BRD-72), from a menu or by a cut pasted there, among the
 * steps the page's undo takes back (BRD-61).
 */
export function useSentThings(
  board: Pick<BoardDTO, "id" | "page">,
  {
    steps,
    engine,
    openPage,
  }: {
    steps: PageSteps;
    engine: Pick<BoardControls, "page" | "going" | "select"> | null;
    openPage: (pageId: string) => void;
  },
) {
  const t = useTranslations("boards.board");
  const { mutateAsync } = useSendThings(board.id);
  const say = useOutcome("boards.errors");
  const shown = board.page.id;
  const format = useFormatter();
  const sayTooMany = () =>
    toast.info(t("sent.tooMany", { max: format.number(BOARD_LIMITS.changesPerBatch) }));

  /** Once the page shown has them, or has them no more: the step before is judged on it. */
  const seen = (ids: readonly string[], isThere: boolean) =>
    new Promise<void>((resolve) => {
      const page = engine?.page;
      const isDone = () => !page || ids.every((id) => !thingOf(page.read(), id) === !isThere);
      if (!page || isDone()) return resolve();
      const end = () => {
        clearTimeout(timer);
        off();
        resolve();
      };
      const off = page.subscribe(() => isDone() && end());
      const timer = setTimeout(end, READ_WAIT_MS);
    });

  /** Sent, all or none; answers what sends them back. */
  const send = async (
    { from, were, are }: Sending,
    to: string,
    known: { base?: number; starts?: string } = {},
  ): Promise<SentStep> => {
    // What this tab drew of them is written first, or it would find them gone.
    for (const page of [from, to]) {
      const isWritten = await historyOf(board.id, page, wireFacet).flush?.();
      if (isWritten === false) throw new Error("What was drawn of the page is not written yet");
    }
    const { landedRevision, started } = await mutateAsync({
      pageId: from,
      input: {
        toPageId: to,
        things: are.map(({ id, parentId, x, y }) => ({ id, parentId, x, y })),
        ...known,
      },
    });
    const ids = are.map(({ id }) => id);
    if (shown === from || shown === to) await seen(ids, shown === to);
    return { on: to, are, to: from, were, base: landedRevision, starts: started };
  };

  const back = async ({ on, are, to, were, base, starts }: SentStep): Promise<SentStep | null> => {
    const page = engine?.page.read();
    const isShown = page?.pageId === on;
    // Read here, a gesture made and taken back since leaves them where they were.
    if (page && isShown && !are.every((one) => stands(one, page))) return null;
    const known = { ...(isShown ? {} : { base }), ...(starts ? { starts } : {}) };
    return send({ from: on, were: are, are: were }, to, known);
  };

  const takeBack: TakeBack<SentStep> = async (step) => {
    const sayLeft = () => toast.info(t("undoSkipped.sent"), { id: UNDO_TOAST });
    let isGone = false;
    const done = await say(back(step), {
      handled: (error) => {
        isGone = isFinal(error);
        if (isChanged(error)) sayLeft();
        return isChanged(error);
      },
    });
    if (!done) return isGone ? null : step;
    if (!done.value) sayLeft();
    return done.value;
  };

  /** From the page shown to another, where they stand. */
  const toPage = (ids: readonly string[], page: { id: string; name: string }) => {
    const were = engine?.going(ids) ?? [];
    if (were.length === 0) return;
    if (were.length > BOARD_LIMITS.changesPerBatch) {
      sayTooMany();
      return;
    }
    const are = were.map((one) => ({ ...one, parentId: null }));
    void steps.write(null, async (record) => {
      const done = await say(send({ from: shown, were, are }, page.id), {
        done: t("sent.done", { page: page.name }),
        offer: () => ({ label: t("sent.open"), onClick: () => openPage(page.id) }),
      });
      if (done) record(done.value);
    });
  };

  /** Cut on another page of the board, and pasted on the one shown. */
  const land = (sending: Sending) => {
    const ids = sending.are.map(({ id }) => id);
    const sayGone = () => toast.info(t("sent.cutGone"));
    if (sending.from === shown) {
      sayGone();
      return;
    }
    if (ids.length > BOARD_LIMITS.changesPerBatch) {
      sayTooMany();
      return;
    }
    void steps.write(null, async (record) => {
      // Pasted twice before the first landed: they are here.
      const page = engine?.page.read();
      if (page && ids.every((id) => thingOf(page, id))) return;
      const done = await say(send(sending, shown), {
        handled: (error) => {
          const isLeft = error instanceof ApiRequestError && error.code === "NODE_NOT_FOUND";
          if (isLeft) sayGone();
          return isLeft;
        },
      });
      if (!done) return;
      record(done.value);
      engine?.select(ids);
    });
  };

  return { toPage, land, takeBack };
}
