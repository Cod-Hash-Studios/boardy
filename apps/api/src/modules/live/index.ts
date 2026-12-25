/** The routes are in `./routes.ts`, mounted by `app.ts` alone. */

export { setLiveTimings, settleRooms } from "./room";
export {
  /** @public what `agents`' `context` tool reads of a person's own board. */
  contextOf,
} from "./service";
