import { contextBridge, ipcRenderer } from "electron";
import type { ShellBridge } from "./contract";

/** Loaded in the shell's own page alone, never in a document. */
const bridge: ShellBridge = {
  send: (command) => ipcRenderer.send("command", command),
  onState: (show) => {
    ipcRenderer.on("state", (_event, state) => show(state));
  },
};

contextBridge.exposeInMainWorld("boardy", bridge);
