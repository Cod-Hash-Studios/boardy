import { app, type Session, session, shell, type WebContents } from "electron";
import { DOCUMENTS, ORIGIN } from "./config";
import { destinationOf, mayFrameLoad, mayUse, switchesOf } from "./guards";

/** What every page is opened with. A page of the product gets no preload (decision 0032). */
export const PAGE = {
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  nodeIntegrationInSubFrames: false,
  nodeIntegrationInWorker: false,
  webSecurity: true,
  allowRunningInsecureContent: false,
  webviewTag: false,
  navigateOnDragDrop: false,
} as const;

export function openInSystem(address: string): void {
  if (destinationOf(address, ORIGIN) === "none") return;
  // With no browser to open it, there is nothing to say that the system has not said.
  shell.openExternal(address).catch(() => {});
}

/** Refuses each permission a page asks or tests, but `guards.ts`'s. */
export function refusePermissions(pages: Session): void {
  pages.setPermissionRequestHandler((_page, permission, answer, details) =>
    answer(
      mayUse(permission, { url: details.requestingUrl, isMainFrame: details.isMainFrame }, ORIGIN),
    ),
  );
  pages.setPermissionCheckHandler((_page, permission, requesting, details) =>
    mayUse(
      permission,
      { url: details.requestingUrl ?? requesting, isMainFrame: details.isMainFrame },
      ORIGIN,
    ),
  );
  pages.setDevicePermissionHandler(() => false);
}

/** The session every document shares. The site's own content security policy is left as served. */
export function documentsSession(): Session {
  return session.fromPartition(DOCUMENTS);
}

interface Move {
  readonly url: string;
  readonly isMainFrame: boolean;
  preventDefault(): void;
}

/**
 * Keeps a page on the product's origin: another address opens in the system's browser, and a new
 * window of ours is handed to `open`.
 */
export function holdDocument(page: WebContents, open: (address: string) => void): void {
  const holdFrame = (move: Move) => {
    if (!move.isMainFrame && !mayFrameLoad(move.url, ORIGIN)) move.preventDefault();
  };
  const holdPage = (move: Move) => {
    if (!move.isMainFrame) return;
    if (destinationOf(move.url, ORIGIN) === "app") return;
    move.preventDefault();
    openInSystem(move.url);
  };
  page.on("will-frame-navigate", holdFrame);
  page.on("will-navigate", holdPage);
  page.on("will-redirect", (move) => {
    holdFrame(move);
    holdPage(move);
  });
  page.setWindowOpenHandler(({ url }) => {
    if (destinationOf(url, ORIGIN) === "app") open(url);
    else openInSystem(url);
    return { action: "deny" };
  });
}

/**
 * Any program may start the app with a switch of Chromium's: one opens the pages to an inspector,
 * another writes the session to a file or sends it to another host. No fuse closes them.
 */
function forgetHowStarted(): void {
  for (const name of switchesOf(process.argv, process.platform)) app.commandLine.removeSwitch(name);
  // Chromium writes there the keys of each connection.
  delete process.env.SSLKEYLOGFILE;
}

/** What holds for every page the process ever makes, whoever makes it. */
export function hardenApp(): void {
  if (app.isPackaged) forgetHowStarted();
  app.enableSandbox();
  app.on("web-contents-created", (_event, page) => {
    page.on("will-attach-webview", (event) => event.preventDefault());
    // Closed until `holdDocument` says where a page's windows go.
    page.setWindowOpenHandler(() => ({ action: "deny" }));
  });
}
