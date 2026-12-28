import { join } from "node:path";
import { BaseWindow, dialog, type WebContents, WebContentsView } from "electron";
import { SIGN_IN_PATHS } from "./addresses";
import { DOCUMENTS, ORIGIN, QUIET } from "./config";
import { holdDocument, openInSystem, PAGE } from "./hardening";
import { locale, words } from "./language";
import type { Command, PaletteEntry, Panel, ShellState, SignInStage } from "./shell/contract";
import { shellView } from "./shell/view";
import { pathOn, type Rectangle, type SavedWindow } from "./state";
import {
  closeTab,
  moveTab,
  NO_TABS,
  openTab,
  reopenTab,
  selectTab,
  stepTab,
  type Tab,
  type Tabs,
  tabShowing,
  updateTab,
} from "./tabs";

const STRIP = 40;
const CLEAR = "#00000000";
/** What Electron paints a window and a page on, unless told otherwise. */
const OPAQUE = "#FFFFFF";
/** Chromium's code for a load another one replaced: no failure. */
const ABORTED = -3;

/** What a window asks of the app. */
export interface Host {
  /** Something a next start would find again moved. */
  changed(): void;
  /** Its last page let it close. */
  closed(window: AppWindow): void;
  /** A page kept the person, so a quit under way stops there. */
  stayed(): void;
  signIn(): void;
  /** Whether the desktop shows through the windows. */
  glass(): boolean;
  signInStage(): SignInStage;
  /** A page of the product was made, which may ask for the agents of the machine. */
  offer(page: WebContents, window: BaseWindow): void;
  actions(): readonly PaletteEntry[];
  act(id: string, window: AppWindow): void;
}

/** A tab's page, made at the first look so ten tabs found again load one. */
interface Page {
  readonly view: WebContentsView;
  signedOut: boolean;
  failed: boolean;
  /** Asked to leave with its window: its tab stays, should another page keep the window open. */
  withWindow: boolean;
}

let lastTab = 0;

export class AppWindow {
  readonly base: BaseWindow;
  readonly #shell: WebContentsView;
  readonly #host: Host;
  readonly #pages = new Map<number, Page>();
  #tabs: Tabs = NO_TABS;
  #palette = false;
  #glass = false;
  /** The shell stands over the page: the palette, or what is shown in place of a document. */
  #over = false;

  constructor(host: Host, bounds: Rectangle | null, tabs: SavedWindow["tabs"], active: number) {
    this.#host = host;
    this.base = new BaseWindow({
      width: 1280,
      height: 832,
      ...bounds,
      minWidth: 640,
      minHeight: 480,
      show: !QUIET,
      title: words().untitled,
      ...(process.platform === "darwin"
        ? {
            titleBarStyle: "hiddenInset",
            trafficLightPosition: { x: 14, y: 13 },
            visualEffectState: "followWindow",
          }
        : {}),
    });
    this.#shell = shellView((command) => this.#obey(command));
    this.base.contentView.addChildView(this.#shell);
    this.base.on("resize", () => {
      this.#layOut();
      host.changed();
    });
    this.base.on("move", () => host.changed());
    // The system gives it back to the view that had it, whose tab may no longer be the one shown.
    this.base.on("focus", () => this.#focus());
    this.base.on("close", (event) => {
      if (this.#pages.size === 0) return;
      event.preventDefault();
      for (const page of this.#pages.values()) {
        page.withWindow = true;
        leave(page.view);
      }
    });
    this.base.on("closed", () => {
      // A view's page outlives its window unless it is closed.
      this.#shell.webContents.close();
      host.closed(this);
    });
    const open = tabs.map((tab) => ({ ...tab, id: ++lastTab }));
    this.#set({ open, active: open[active]?.id ?? null, closed: [] });
  }

  saved(): SavedWindow {
    const { open, active } = this.#tabs;
    return {
      bounds: this.base.getNormalBounds(),
      tabs: open.map(({ path, title }) => ({ path, title })),
      active: Math.max(
        open.findIndex(({ id }) => id === active),
        0,
      ),
    };
  }

  /** The page shown, for the menu. */
  get page() {
    return this.#shown()?.view.webContents ?? null;
  }

  open(path: string): void {
    this.#set(openTab(this.#tabs, { id: ++lastTab, path, title: words().untitled }));
  }

  /** Whether a tab shows this page already, which is then the one shown. */
  show(path: string): boolean {
    const tab = tabShowing(this.#tabs, path);
    if (tab) this.#set(selectTab(this.#tabs, tab.id));
    return tab !== undefined;
  }

  close(id = this.#tabs.active): void {
    if (id === null) return;
    const page = this.#pages.get(id);
    if (page) leave(page.view);
    else this.#gone(id);
  }

  reopen(id?: number): void {
    this.#set(reopenTab(this.#tabs, id));
  }

  step(by: 1 | -1): void {
    this.#set(stepTab(this.#tabs, by));
  }

  togglePalette(): void {
    this.#palette = !this.#palette;
    this.#draw();
  }

  openInBrowser(): void {
    const tab = this.#tabs.open.find(({ id }) => id === this.#tabs.active);
    if (tab) openInSystem(ORIGIN + tab.path);
  }

  /** The person signed in, or out, elsewhere: each page that waited loads what it was to show. */
  signedIn(): void {
    for (const [id, page] of this.#pages) if (page.signedOut) this.#load(id, page);
    this.#draw();
  }

  /** The sign-in's stage moved, or the glass. */
  redraw(): void {
    this.#draw();
  }

  #shown(): Page | undefined {
    return this.#tabs.active === null ? undefined : this.#pages.get(this.#tabs.active);
  }

  #set(tabs: Tabs): void {
    if (tabs === this.#tabs) return;
    this.#tabs = tabs;
    const { active } = tabs;
    if (active === null) {
      this.base.close();
      return;
    }
    if (!this.#pages.has(active)) this.#load(active, this.#make(active));
    this.#draw();
    // A press on the strip took it, even on the tab already shown.
    this.#focus();
    this.#host.changed();
  }

  /**
   * The keyboard is the page's, or the shell's while it stands over it. Never of a window behind,
   * which a page's focus would bring to the front on macOS and Linux.
   */
  #focus(): void {
    if (this.base.isFocused()) (this.#over ? this.#shell.webContents : this.page)?.focus();
  }

  #make(id: number): Page {
    const view = new WebContentsView({
      webPreferences: {
        ...PAGE,
        partition: DOCUMENTS,
        preload: join(import.meta.dirname, "pages", "preload.cjs"),
      },
    });
    const page: Page = { view, signedOut: false, failed: false, withWindow: false };
    this.#pages.set(id, page);
    if (this.#glass) view.setBackgroundColor(CLEAR);
    // Under the shell, which draws the palette over it.
    this.base.contentView.addChildView(view, 0);
    const contents = view.webContents;
    this.#host.offer(contents, this.base);
    holdDocument(contents, (address) => {
      const path = pathOn(address, ORIGIN);
      if (path !== null) this.open(path);
    });
    const at = (address: string) => {
      const path = pathOn(address, ORIGIN);
      if (path === null) return;
      page.failed = false;
      // The web app's own sign-in page never shows here: the shell's panel stands over it, and the
      // tab keeps the address it was to show.
      page.signedOut = SIGN_IN_PATHS.has(new URL(address).pathname);
      if (!page.signedOut) this.#tabs = updateTab(this.#tabs, id, { path });
      this.#draw();
      this.#host.changed();
    };
    contents.on("did-navigate", (_event, address) => at(address));
    contents.on("did-navigate-in-page", (_event, address, isMainFrame) => {
      if (isMainFrame) at(address);
    });
    contents.on("page-title-updated", (_event, title) => {
      if (page.signedOut) return;
      const named = title.replace(/ · [^·]*$/, "") || words().untitled;
      this.#tabs = updateTab(this.#tabs, id, { title: named.slice(0, 500) });
      this.#draw();
      this.#host.changed();
    });
    const fail = () => {
      page.failed = true;
      this.#draw();
    };
    contents.on("did-fail-load", (_event, code, _why, _address, isMainFrame) => {
      if (isMainFrame && code !== ABORTED) fail();
    });
    contents.on("render-process-gone", (_event, { reason }) => {
      if (reason !== "clean-exit") fail();
    });
    contents.on("will-prevent-unload", (event) => {
      // Preventing this event lets the page go.
      if (this.#mayLeave()) event.preventDefault();
      else {
        page.withWindow = false;
        this.#set(selectTab(this.#tabs, id));
        this.#host.stayed();
      }
    });
    contents.on("destroyed", () => this.#gone(id));
    return page;
  }

  #mayLeave(): boolean {
    const { message, detail, leave: go, stay } = words().leave;
    const answer = dialog.showMessageBoxSync(this.base, {
      type: "question",
      message,
      detail,
      buttons: [go, stay],
      defaultId: 1,
      cancelId: 1,
    });
    return answer === 0;
  }

  /** A tab whose page is closed, or that had none. */
  #gone(id: number): void {
    const page = this.#pages.get(id);
    this.#pages.delete(id);
    if (this.base.isDestroyed()) return;
    if (page) this.base.contentView.removeChildView(page.view);
    if (!page?.withWindow) this.#set(closeTab(this.#tabs, id));
    else if (this.#pages.size === 0) this.base.close();
  }

  #load(id: number, { view }: Page): void {
    const tab = this.#tabs.open.find((open) => open.id === id);
    // A failure is `did-fail-load`'s.
    if (tab) view.webContents.loadURL(ORIGIN + tab.path).catch(() => {});
  }

  #panel(): Panel | null {
    const page = this.#shown();
    if (page?.failed) return "unreachable";
    if (page?.signedOut) return this.#host.signInStage();
    return null;
  }

  #entries(): readonly PaletteEntry[] {
    const entry = (group: "tabs" | "closed") => (tab: Tab) => ({
      id: `${group}:${tab.id}`,
      group,
      label: tab.title,
    });
    return [
      ...this.#tabs.open.filter(({ id }) => id !== this.#tabs.active).map(entry("tabs")),
      ...this.#tabs.closed.map(entry("closed")),
      ...this.#host.actions(),
    ];
  }

  #layOut(): void {
    const { width, height } = this.base.getContentBounds();
    this.#shell.setBounds({ x: 0, y: 0, width, height: this.#over ? height : STRIP });
    for (const { view } of this.#pages.values())
      view.setBounds({ x: 0, y: STRIP, width, height: Math.max(height - STRIP, 0) });
  }

  /** Never called for off at first, so a window without glass is left as Electron made it. */
  #setGlass(glass: boolean): void {
    if (glass === this.#glass) return;
    this.#glass = glass;
    this.base.setVibrancy(glass ? "sidebar" : null);
    // The blur is drawn under the window's own colour, and under each page's.
    const ground = glass ? CLEAR : OPAQUE;
    this.base.setBackgroundColor(ground);
    for (const { view } of this.#pages.values()) view.setBackgroundColor(ground);
  }

  #draw(): void {
    if (this.base.isDestroyed()) return;
    this.#setGlass(this.#host.glass());
    const panel = this.#panel();
    for (const [id, { view }] of this.#pages)
      view.setVisible(id === this.#tabs.active && panel === null);
    const over = this.#palette || panel !== null;
    const moved = over !== this.#over;
    this.#over = over;
    this.#layOut();
    if (moved) this.#focus();
    const state: ShellState = {
      locale: locale(),
      mac: process.platform === "darwin",
      glass: this.#glass,
      tabs: this.#tabs.open.map(({ id, title }) => ({ id, title })),
      active: this.#tabs.active,
      panel,
      palette: this.#palette ? this.#entries() : null,
    };
    this.#shell.webContents.send("state", state);
  }

  #obey(command: Command): void {
    switch (command.kind) {
      case "ready":
        this.#draw();
        break;
      case "new-tab":
        this.#host.act("new-tab", this);
        break;
      case "select":
        this.#set(selectTab(this.#tabs, command.tab));
        break;
      case "close":
        this.close(command.tab);
        break;
      case "move":
        this.#set(moveTab(this.#tabs, command.tab, command.to));
        break;
      case "panel": {
        const page = this.#shown();
        if (page?.failed && this.#tabs.active !== null) this.#load(this.#tabs.active, page);
        else if (page?.signedOut) this.#host.signIn();
        break;
      }
      case "dismiss":
        if (this.#palette) this.togglePalette();
        break;
      case "pick": {
        if (this.#palette) this.togglePalette();
        const [group, id = ""] = command.id.split(":");
        if (group === "tabs") this.#set(selectTab(this.#tabs, Number(id)));
        else if (group === "closed") this.reopen(Number(id));
        else this.#host.act(id, this);
      }
    }
  }
}

/** Asks the page first, which may hold something unsaved; a dead one has no answer to give. */
function leave({ webContents }: WebContentsView): void {
  webContents.close({ waitForBeforeUnload: !webContents.isCrashed() });
}
