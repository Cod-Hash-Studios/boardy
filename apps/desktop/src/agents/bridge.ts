import {
  LOCAL_AGENT_IDS,
  type LocalKeyInput,
  type LocalRun,
  type LocalRunInput,
  localKeySchema,
  localRunSchema,
} from "@app/types/modules/agents/local";
import type { BaseWindow, IpcMainInvokeEvent, WebContents } from "electron";
import { z } from "zod";
import { ORIGIN } from "../config";
import { mayAskAgents } from "../guards";
import { ASK, RUN_CHANGED } from "../pages/contract";
import type { Agents } from "./agents";

/** The pages that may ask for the agents, each a tab of a window of the app. */
const pages = new Set<WebContents>();

const mayAsk = (frame: IpcMainInvokeEvent["senderFrame"]) =>
  frame !== null &&
  !frame.detached &&
  mayAskAgents({ origin: frame.origin, isMainFrame: frame.parent === null }, ORIGIN);

/** Opens the agents to one page, whose every message is read by the contract's schema. */
export function offerAgents(page: WebContents, window: BaseWindow, agents: Agents): void {
  const on = <T, A>(channel: string, schema: z.ZodType<T>, answer: (input: T) => A) =>
    // The page's own channel: no other page of the process reaches it.
    page.ipc.handle(channel, (event, input: unknown) => {
      if (!mayAsk(event.senderFrame)) throw new Error("Not a page of the product");
      return answer(schema.parse(input));
    });
  on(ASK.agents, z.undefined(), () => agents.list());
  on<LocalKeyInput, Promise<boolean>>(ASK.keepKey, localKeySchema, (input) =>
    agents.keepKey(input),
  );
  on(ASK.tools, z.enum(LOCAL_AGENT_IDS), (agent) => agents.tools(agent));
  on<LocalRunInput, unknown>(ASK.run, localRunSchema, (input) => agents.run(input, window));
  on(ASK.stop, z.uuid(), (boardId) => agents.runs.stop(boardId));
  on(ASK.runOf, z.uuid(), (boardId) => agents.runs.of(boardId));
  pages.add(page);
  page.once("destroyed", () => pages.delete(page));
}

/** Tells every page open: the board may be shown in several tabs. */
export function tellPages(run: LocalRun): void {
  for (const page of pages) if (mayAsk(page.mainFrame)) page.mainFrame.send(RUN_CHANGED, run);
}
