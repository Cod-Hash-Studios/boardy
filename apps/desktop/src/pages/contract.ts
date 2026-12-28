/** The messages between a page of the product and the main process: `boardyDesktop`'s, and no other. */
export const ASK = {
  agents: "agents:list",
  keepKey: "agents:keep-key",
  tools: "agents:tools",
  run: "agents:run",
  stop: "agents:stop",
  runOf: "agents:run-of",
} as const;

export const RUN_CHANGED = "agents:changed";
