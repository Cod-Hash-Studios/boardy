import { MESSAGES, type Messages } from "../messages";
import type { Command, PaletteEntry, ShellBridge, ShellState } from "./contract";
import { found } from "./palette";

declare global {
  interface Window {
    readonly boardy: ShellBridge;
  }
}

/** The shell's own page: the tabs, what stands in place of a document, and the palette. */

function byId<T extends HTMLElement>(id: string, kind: new () => T): T {
  const element = document.getElementById(id);
  if (!(element instanceof kind)) throw new Error(`#${id} is not on the page`);
  return element;
}

const send = (command: Command) => window.boardy.send(command);
const strip = byId("tabs", HTMLDivElement);
const newTab = byId("new-tab", HTMLButtonElement);
const panel = byId("panel", HTMLElement);
const palette = byId("palette", HTMLDivElement);
const box = byId("palette-box", HTMLDivElement);
const search = byId("palette-search", HTMLInputElement);
const list = byId("palette-list", HTMLDivElement);
const empty = byId("palette-empty", HTMLParagraphElement);

/** How long a file is held over a tab before the tab opens, in milliseconds. */
const HELD_MS = 500;

let words: Messages["shell"] = MESSAGES.en.shell;
let entries: readonly PaletteEntry[] | null = null;
let chosen = 0;
/** The tab dragged along the strip, kept here: what a page drags may say anything of itself. */
let dragged: number | null = null;
let under: number | null = null;
let held: ReturnType<typeof setTimeout> | undefined;

/** The tab a file is held over opens, so the file reaches a page that was not shown. */
function holdOver(tab: number | null): void {
  if (tab === under) return;
  under = tab;
  clearTimeout(held);
  if (tab === null) return;
  held = setTimeout(() => {
    // The strip is drawn again under it, so no leaving will be told.
    under = null;
    send({ kind: "select", tab });
  }, HELD_MS);
}

function tabOf(tab: ShellState["tabs"][number], at: number, active: boolean): HTMLElement {
  const item = document.createElement("div");
  item.className = "tab";
  item.toggleAttribute("data-active", active);
  item.draggable = true;
  item.ondragstart = () => {
    dragged = tab.id;
  };
  item.ondragend = () => {
    dragged = null;
  };
  item.ondragenter = (event) => {
    holdOver(!active && event.dataTransfer?.types.includes("Files") ? tab.id : null);
  };
  item.ondragover = (event) => {
    if (dragged !== null) event.preventDefault();
  };
  item.ondrop = () => {
    if (dragged !== null) send({ kind: "move", tab: dragged, to: at });
    dragged = null;
  };
  const title = document.createElement("button");
  title.type = "button";
  title.className = "tab-title";
  title.role = "tab";
  title.ariaSelected = String(active);
  title.tabIndex = active ? 0 : -1;
  title.textContent = tab.title;
  title.title = tab.title;
  title.onclick = () => send({ kind: "select", tab: tab.id });
  const close = document.createElement("button");
  close.type = "button";
  close.className = "tab-close";
  close.textContent = "×";
  close.ariaLabel = words.close.replace("{title}", tab.title);
  close.onclick = () => send({ kind: "close", tab: tab.id });
  item.onauxclick = (event) => {
    if (event.button === 1) send({ kind: "close", tab: tab.id });
  };
  item.append(title, close);
  return item;
}

function drawPalette(): void {
  const shown = found(entries ?? [], search.value);
  chosen = Math.min(chosen, Math.max(shown.length - 1, 0));
  list.replaceChildren(
    ...shown.flatMap((entry, at) => {
      const row = document.createElement("div");
      row.className = "entry";
      row.id = `entry-${at}`;
      row.role = "option";
      row.ariaSelected = String(at === chosen);
      row.textContent = entry.label;
      row.onclick = () => send({ kind: "pick", id: entry.id });
      if (entry.group === shown[at - 1]?.group) return [row];
      const group = document.createElement("div");
      group.className = "group";
      group.role = "presentation";
      group.textContent = words.groups[entry.group];
      return [group, row];
    }),
  );
  empty.textContent = shown.length === 0 ? words["nothing-found"] : "";
  search.setAttribute("aria-activedescendant", shown.length === 0 ? "" : `entry-${chosen}`);
  document.getElementById(`entry-${chosen}`)?.scrollIntoView({ block: "nearest" });
}

window.boardy.onState((state) => {
  words = MESSAGES[state.locale].shell;
  document.documentElement.lang = state.locale;
  document.documentElement.classList.toggle("mac", state.mac);
  document.documentElement.classList.toggle("glass", state.glass);
  strip.ariaLabel = words.tabs;
  newTab.ariaLabel = MESSAGES[state.locale].menu["new-tab"];
  strip.replaceChildren(...state.tabs.map((tab, at) => tabOf(tab, at, tab.id === state.active)));

  panel.hidden = state.panel === null;
  if (state.panel) {
    byId("panel-title", HTMLHeadingElement).textContent = words[state.panel].title;
    byId("panel-description", HTMLParagraphElement).textContent = words[state.panel].description;
    byId("panel-action", HTMLButtonElement).textContent = words[state.panel].action;
  }

  const opened = entries === null && state.palette !== null;
  entries = state.palette;
  palette.hidden = entries === null;
  box.ariaLabel = words.palette;
  search.ariaLabel = words.search;
  search.placeholder = words.search;
  if (opened) {
    search.value = "";
    chosen = 0;
    search.focus();
  }
  if (entries) drawPalette();
});

// Nothing but a tab is dropped on the shell, the palette's field included.
document.ondrop = (event) => event.preventDefault();
strip.ondragleave = ({ relatedTarget }) => {
  if (!(relatedTarget instanceof Node && strip.contains(relatedTarget))) holdOver(null);
};
newTab.onclick = () => send({ kind: "new-tab" });
byId("panel-action", HTMLButtonElement).onclick = () => send({ kind: "panel" });
palette.onclick = (event) => {
  if (event.target === palette) send({ kind: "dismiss" });
};
search.oninput = () => {
  chosen = 0;
  drawPalette();
};
search.onkeydown = (event) => {
  const shown = found(entries ?? [], search.value);
  if (event.key === "Escape") send({ kind: "dismiss" });
  else if (event.key === "Enter") {
    const entry = shown[chosen];
    if (entry) send({ kind: "pick", id: entry.id });
  } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && shown.length > 0) {
    chosen = (chosen + (event.key === "ArrowDown" ? 1 : shown.length - 1)) % shown.length;
    drawPalette();
  } else return;
  event.preventDefault();
};

send({ kind: "ready" });
