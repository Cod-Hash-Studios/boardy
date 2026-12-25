import { liveEventSchema } from "@app/types/modules/live/dto";
import type {
  LiveMovesInput,
  PublicMovesInput,
  PublicPresenceInput,
} from "@app/types/modules/live/inputs";
import { type ApiRequestOptions, call, callStream, type MadeIn } from "../../api-client";

/** A tab's room on a board (BRD-08): its events, until it ends or `options.signal` aborts. */
export function streamRoom(boardId: string, options: MadeIn) {
  return callStream(
    "POST /api/v1/boards/{id}/live",
    liveEventSchema,
    { params: { id: boardId } },
    options,
  );
}

/** A tab's cursor and drag, posted with its room's key alone. */
export async function sendMoves(moves: LiveMovesInput, options?: ApiRequestOptions): Promise<void> {
  await call("POST /api/v1/live/moves", { body: moves }, options);
}

/** BRD-41: the page of a public link says its reader is there, or that they leave. */
export async function tellPublicPresence(
  input: PublicPresenceInput,
  options?: ApiRequestOptions,
): Promise<void> {
  await call("POST /api/v1/public/board/presence", { body: input }, options);
}

/** BRD-08: the page of a public link posts its reader's cursor, as a tab posts its moves. */
export async function tellPublicMoves(
  input: PublicMovesInput,
  options?: ApiRequestOptions,
): Promise<void> {
  await call("POST /api/v1/public/board/moves", { body: input }, options);
}
