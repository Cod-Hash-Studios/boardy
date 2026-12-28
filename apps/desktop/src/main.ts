import { join } from "node:path";
import identity from "@app/types/identity" with { type: "json" };
import { DESKTOP_SCHEME } from "@app/types/modules/auth/desktop-links";
import { app, BaseWindow, Menu, screen } from "electron";
import { homeOf } from "./addresses";
import { Agents } from "./agents/agents";
import { offerAgents, tellPages } from "./agents/bridge";
import {
  alsoForget,
  beforeSignOut,
  boundCache,
  emptyAtSignOut,
  emptyCache,
  settleCache,
} from "./cache";
import { DATA_FOLDER, ORIGIN, QUIET } from "./config";
import { Glass } from "./glass";
import { documentsSession, hardenApp, openInSystem, refusePermissions } from "./hardening";
import { locale, words } from "./language";
import { linkIn, pageOfLink } from "./links";
import { Actions } from "./menu";
import { announce } from "./notifications";
import { exchange } from "./product";
import type { SignInStage } from "./shell/contract";
import { declareShell, serveShell } from "./shell/view";
import { SignIn } from "./sign-in";
import { loadWindows, reachable, type SavedWindow, saveWindows } from "./state";
import { Updates } from "./updates";
import { AppWindow, type Host } from "./window";

if (QUIET) {
  // Before `ready`, when macOS would put the icon in the Dock.
  if (process.platform === "darwin") app.setActivationPolicy("prohibited");
  app.dock?.hide();
  // The person's keychain would ask them for its password.
  app.commandLine.appendSwitch("use-mock-keychain");
}
if (DATA_FOLDER) app.setPath("userData", DATA_FOLDER);
// Windows shows the notifications of the shortcut that bears this name, the installer's.
if (app.isPackaged) app.setAppUserModelId(identity.bundleId);

hardenApp();
boundCache();
declareShell();

const STATE_FILE = join(app.getPath("userData"), "windows.json");
const SAVE_AFTER = 500;

/** The last used last. */
const windows: AppWindow[] = [];
const signIn = new SignIn();
const updates = new Updates();
const glass = new Glass();
const agents = new Agents(app.getPath("userData"), tellPages);
alsoForget(() => agents.forget());
let signInStage: SignInStage = "sign-in";
let quitting = false;
/** The quit under way leads to the next version. */
let restarting = false;
let saving: NodeJS.Timeout | undefined;
let saved: Promise<void> = Promise.resolve();

const current = () => windows.at(-1) ?? null;

/** One write after another. A lost one costs the tabs' places, which the next writes again. */
function save(): void {
  clearTimeout(saving);
  // The last window closed is the one the next start opens.
  if (windows.length === 0) return;
  const state = windows.map((window) => window.saved());
  saved = saved.then(() => saveWindows(STATE_FILE, state)).catch(() => {});
}

function setSignInStage(stage: SignInStage): void {
  signInStage = stage;
  for (const window of windows) window.redraw();
}

const host: Host = {
  changed: () => {
    if (quitting) return;
    clearTimeout(saving);
    saving = setTimeout(save, SAVE_AFTER);
  },
  closed: (window) => {
    windows.splice(windows.indexOf(window), 1);
    if (!quitting) save();
  },
  stayed: () => {
    quitting = false;
    restarting = false;
  },
  signIn: () => {
    openInSystem(ORIGIN + signIn.begin());
    setSignInStage("waiting");
  },
  glass: () => glass.on,
  signInStage: () => signInStage,
  offer: (page, window) => offerAgents(page, window, agents),
  actions: () => actions.entries(),
  act: (id, window) => actions.run(id, window),
};

function openWindow({ bounds, tabs, active }: SavedWindow): AppWindow {
  const window = new AppWindow(host, bounds, tabs, active);
  windows.push(window);
  window.base.on("focus", () => {
    windows.push(...windows.splice(windows.indexOf(window), 1));
  });
  return window;
}

const home = (): SavedWindow => ({
  bounds: null,
  tabs: [{ path: homeOf(locale()), title: words().untitled }],
  active: 0,
});

async function restore(): Promise<void> {
  const screens = screen.getAllDisplays().map(({ workArea }) => workArea);
  const found = await loadWindows(STATE_FILE, ORIGIN);
  if (windows.length > 0) return;
  for (const window of found.length > 0 ? found : [home()])
    openWindow({ ...window, bounds: reachable(window.bounds, screens) });
}

function open(path: string): void {
  const window = current();
  if (window) window.open(path);
  else openWindow({ ...home(), tabs: [{ path, title: words().untitled }] });
  front();
}

/** In the tab that shows it already, whichever window holds it, or in a new one. */
async function openLink(path: string): Promise<void> {
  // On a Mac the app may run with no window: the tabs of the last one come back with the page.
  if (windows.length === 0) await restore();
  const holder = windows.findLast((window) => window.show(path));
  if (!holder) return open(path);
  windows.push(...windows.splice(windows.indexOf(holder), 1));
  front();
}

function front(): void {
  const base = current()?.base;
  if (QUIET || !base) return;
  if (base.isMinimized()) base.restore();
  base.show();
  app.focus({ steal: true });
}

function restart(): void {
  restarting = true;
  // Every page may keep the person first, then the last window closed installs.
  if (windows.length > 0) app.quit();
  else updates.install();
}

const actions = new Actions({
  openWindow: () => void openWindow(home()),
  openTab: (window) => (window ? window.open(homeOf(locale())) : void openWindow(home())),
  current,
  restart,
  updates,
});

/** Links that came before the windows, a cold start's own: `null` once they are up. */
let early: string[] | null = [];

/** A link of the app's own scheme, which any program or page may send. */
function follow(address: string): void {
  if (early) {
    early.push(address);
    return;
  }
  const path = pageOfLink(address, ORIGIN);
  void (path === null ? comeBack(address) : openLink(path));
}

/** The sign-in's answer, or nothing. */
async function comeBack(address: string): Promise<void> {
  const taken = signIn.take(address);
  if (!taken) return;
  // Another person may be the one who signs in.
  await emptyCache();
  const done = await exchange(taken);
  setSignInStage(done ? "sign-in" : "refused");
  if (done) for (const window of windows) window.signedIn();
  front();
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  // macOS sends the link here; elsewhere it is an argument of a second start.
  app.on("open-url", (event, address) => {
    event.preventDefault();
    follow(address);
  });
  app.on("second-instance", (_event, argv) => {
    const address = linkIn(argv);
    if (address) follow(address);
    else front();
  });
  app.on("before-quit", () => {
    if (quitting) return;
    save();
    quitting = true;
  });
  app.on("window-all-closed", () => {
    const settled = Promise.allSettled([saved, settleCache()]);
    if (!quitting && process.platform === "darwin") return;
    // A window that waited for its pages stopped the quit: it starts again, once the disk is settled.
    void settled.then(() => (restarting ? updates.install() : app.quit()));
  });
  // Past every page that may keep the person.
  app.on("will-quit", () => agents.quit());
  app.on("activate", () => {
    if (BaseWindow.getAllWindows().length === 0) void restore();
  });
  void app.whenReady().then(async () => {
    // An unpackaged run would claim the scheme for Electron itself.
    if (app.isPackaged) app.setAsDefaultProtocolClient(DESKTOP_SCHEME);
    refusePermissions(documentsSession());
    emptyAtSignOut();
    beforeSignOut(() => agents.withdraw());
    void settleCache();
    serveShell();
    Menu.setApplicationMenu(actions.menu());
    await glass.begin(() => {
      for (const window of windows) window.redraw();
    });
    await restore();
    const started = linkIn(process.argv);
    const waiting = started ? [started, ...(early ?? [])] : (early ?? []);
    early = null;
    for (const address of waiting) follow(address);
    announce(open);
    void updates.begin({ changed: () => Menu.setApplicationMenu(actions.menu()), restart });
  });
}
