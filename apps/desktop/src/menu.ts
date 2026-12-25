import { app, Menu, type MenuItemConstructorOptions } from "electron";
import { words } from "./language";
import type { Messages } from "./messages";
import type { Release } from "./release";
import type { PaletteEntry } from "./shell/contract";
import type { AppWindow } from "./window";

/** What the menu and the palette both do. `null` when no window is open. */
export type Act = (window: AppWindow | null) => void;
type Word = keyof Messages["menu"];

const shown = (window: AppWindow | null) => window?.page ?? null;

/**
 * A page hears a key first and may keep it: the board's own shortcuts win over a menu's. The zoom
 * is the board's, so the menu has none.
 */
function actions({
  openWindow,
  openTab,
  restart,
}: Pick<Host, "openWindow" | "openTab" | "restart">) {
  return {
    "new-tab": { key: "CmdOrCtrl+T", act: openTab },
    "new-window": { key: "CmdOrCtrl+N", act: openWindow },
    "reopen-tab": { key: "CmdOrCtrl+Shift+T", act: (window) => window?.reopen() },
    "close-tab": { key: "CmdOrCtrl+W", act: (window) => window?.close() },
    "close-window": { key: "CmdOrCtrl+Shift+W", act: (window) => window?.base.close() },
    "next-tab": { key: "Ctrl+Tab", act: (window) => window?.step(1) },
    "previous-tab": { key: "Ctrl+Shift+Tab", act: (window) => window?.step(-1) },
    reload: { key: "CmdOrCtrl+R", act: (window) => shown(window)?.reload() },
    back: { key: "CmdOrCtrl+[", act: (window) => shown(window)?.navigationHistory.goBack() },
    forward: { key: "CmdOrCtrl+]", act: (window) => shown(window)?.navigationHistory.goForward() },
    "open-in-browser": { key: undefined, act: (window) => window?.openInBrowser() },
    "go-to": { key: "CmdOrCtrl+P", act: (window) => window?.togglePalette() },
    restart: { key: undefined, act: restart },
  } satisfies Partial<Record<Word, { key: string | undefined; act: Act }>>;
}
export type ActionName = keyof ReturnType<typeof actions>;

export interface Host {
  openWindow(): void;
  readonly openTab: Act;
  current(): AppWindow | null;
  /** The app quits, and starts as its next version. */
  restart(): void;
  readonly updates: { readonly release: Release | null; readonly ready: boolean };
}

export class Actions {
  readonly #all: ReturnType<typeof actions>;
  readonly #host: Host;

  constructor(host: Host) {
    this.#all = actions(host);
    this.#host = host;
  }

  run(id: string, window: AppWindow): void {
    if (Object.hasOwn(this.#all, id)) this.#all[id as ActionName].act(window);
  }

  /** All but the palette itself, and the restart until a version waits for it. */
  entries(): readonly PaletteEntry[] {
    return (Object.keys(this.#all) as ActionName[])
      .filter((name) => name !== "go-to" && (name !== "restart" || this.#host.updates.ready))
      .map((name) => ({ id: `actions:${name}`, group: "actions", label: words().menu[name] }));
  }

  menu(): Menu {
    const label = words().menu;
    const mac = process.platform === "darwin";
    const item = (name: ActionName): MenuItemConstructorOptions => {
      const { key, act } = this.#all[name];
      return {
        id: name,
        label: label[name],
        ...(key ? { accelerator: key } : {}),
        click: () => act(this.#host.current()),
      };
    };
    /** Electron names its roles in English, whatever the system's language. */
    const role = (
      name: Word,
      is: NonNullable<MenuItemConstructorOptions["role"]>,
    ): MenuItemConstructorOptions => ({ label: label[name], role: is });
    const line: MenuItemConstructorOptions = { type: "separator" };
    const { release, ready } = this.#host.updates;
    const version: MenuItemConstructorOptions[] = [
      role("about", "about"),
      ...(ready ? [item("restart")] : []),
      ...(release === "unsigned" ? [{ label: label.unsigned, enabled: false }] : []),
      line,
    ];
    return Menu.buildFromTemplate([
      ...(mac
        ? [
            {
              label: app.name,
              submenu: [
                ...version,
                role("hide", "hide"),
                role("hide-others", "hideOthers"),
                role("show-all", "unhide"),
                line,
                role("quit", "quit"),
              ],
            },
          ]
        : []),
      {
        label: label.file,
        submenu: [
          item("new-tab"),
          item("new-window"),
          item("reopen-tab"),
          line,
          item("open-in-browser"),
          line,
          item("close-tab"),
          item("close-window"),
          ...(mac ? [] : [line, ...version, role("quit", "quit")]),
        ],
      },
      {
        label: label.edit,
        submenu: [
          role("undo", "undo"),
          role("redo", "redo"),
          line,
          role("cut", "cut"),
          role("copy", "copy"),
          role("paste", "paste"),
          role("paste-plain", "pasteAndMatchStyle"),
          role("select-all", "selectAll"),
        ],
      },
      {
        label: label.view,
        submenu: [
          item("go-to"),
          line,
          item("back"),
          item("forward"),
          item("reload"),
          line,
          role("full-screen", "togglefullscreen"),
          ...(app.isPackaged
            ? []
            : [
                {
                  label: label.developer,
                  click: () => shown(this.#host.current())?.openDevTools({ mode: "detach" }),
                },
              ]),
        ],
      },
      {
        label: label.window,
        role: "windowMenu",
        submenu: [
          role("minimize", "minimize"),
          role("zoom", "zoom"),
          line,
          item("next-tab"),
          item("previous-tab"),
          ...(mac ? [line, role("front", "front")] : []),
        ],
      },
    ]);
  }
}
