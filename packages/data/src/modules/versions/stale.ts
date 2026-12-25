import type { StaleKeys, StaleShare } from "../../hooks/stale-share";
import { archivesKeys } from "../archives/keys";
import { boardKeys } from "../boards/keys";
import { boardCards } from "../boards/stale";
import { commentsKeys } from "../comments/keys";
import { designKeys } from "../design/keys";
import { proposalsKeys } from "../proposals/keys";
import { screenKeys } from "../screens/keys";
import { versionsKeys } from "./keys";

/**
 * A version is cut by the write that ends a pass or follows a calm half hour, never by an act of
 * its own: whatever changes a board leaves its history stale, so an open history shows the pass
 * that just closed.
 */
const history: StaleKeys = (organizationId, board) => [
  versionsKeys.scope(organizationId, board?.id),
];

const ofBoard = [
  versionsKeys,
  boardKeys,
  screenKeys,
  designKeys,
  proposalsKeys,
  commentsKeys,
] as const;

/** What a restore writes, the whole board, its files and what it sends to the archives, and a delivery tells. */
export const restored = [...ofBoard, archivesKeys] as const;

export const versionsStale = {
  version: (organizationId, board) => [
    ...ofBoard.map((keys) => keys.scope(organizationId, board?.id)),
    ...boardCards(organizationId, board),
    designKeys.libraries(organizationId),
    archivesKeys.scope(organizationId),
  ],
  board: history,
  page: history,
  node: history,
  screen: history,
} satisfies StaleShare;
