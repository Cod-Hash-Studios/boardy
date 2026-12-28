/** The routes are in `./routes.ts`, mounted by `app.ts` alone. */
export {
  /** @public what `agents` fills: the links a thread is handed to and written by. */
  type AgentLinksOfThreads,
  agentLinksHook,
} from "./links";
export {
  handThread,
  /** @public a link withdrawn takes back the threads it held (CMT-10), called by `agents`. */
  unhandThreadsOf,
} from "./service";
