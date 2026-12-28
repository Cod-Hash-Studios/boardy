import type {
  LOCAL_AGENTS_BRIDGE,
  LocalAgentsBridge,
  LocalRun,
} from "@app/types/modules/agents/local";
import { contextBridge, ipcRenderer } from "electron";
import { ASK, RUN_CHANGED } from "./contract";

/**
 * Loaded in the pages of the product, never in a frame inside one. It asks: the main process alone
 * decides, on who asks and what (`agents/bridge.ts`).
 */
const bridge: LocalAgentsBridge = {
  agents: () => ipcRenderer.invoke(ASK.agents),
  keepKey: (input) => ipcRenderer.invoke(ASK.keepKey, input),
  tools: (agent) => ipcRenderer.invoke(ASK.tools, agent),
  remarks: true,
  brief: (input) => ipcRenderer.invoke(ASK.run, { ...input, brief: true }),
  run: (input) => ipcRenderer.invoke(ASK.run, input),
  stop: (boardId) => ipcRenderer.invoke(ASK.stop, boardId),
  runOf: (boardId) => ipcRenderer.invoke(ASK.runOf, boardId),
  onRun: (listener) => {
    // Electron's event, which holds the sender, never reaches the page.
    const heard = (_event: unknown, run: LocalRun) => listener(run);
    ipcRenderer.on(RUN_CHANGED, heard);
    return () => {
      ipcRenderer.off(RUN_CHANGED, heard);
    };
  },
};

/** Written again: the contract's own would bring its schemas into every page. */
const NAME: typeof LOCAL_AGENTS_BRIDGE = "boardyDesktop";
contextBridge.exposeInMainWorld(NAME, bridge);
