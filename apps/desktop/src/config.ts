import { join } from "node:path";
import { app } from "electron";
import { PRODUCT } from "./addresses";

/** What a developer or a test sets; a packaged app reads none of it. */
const setting = (name: string) => (app.isPackaged ? undefined : process.env[name]);

/** The web app's origin, the only one a document shows. */
export const ORIGIN = new URL(setting("BOARDY_DESKTOP_ORIGIN") ?? PRODUCT).origin;

/** The journey's mode: no window shown, no Dock icon, no focus taken, no dialog. */
export const QUIET = setting("BOARDY_DESKTOP_QUIET") === "1";

/** Where the journey keeps what the app writes. */
export const DATA_FOLDER = setting("BOARDY_DESKTOP_DATA");

/** The one folder where the journey keeps its stand-ins of the agents: no other is looked in. */
export const AGENTS_FOLDER = setting("BOARDY_DESKTOP_AGENTS");

/** What a signed build says of its updates; an unsigned one has none, nor a developer's run. */
export const UPDATES_FILE = app.isPackaged
  ? join(process.resourcesPath, "app-update.yml")
  : setting("BOARDY_DESKTOP_UPDATES");

/** The documents' cookies and storage, kept apart from the shell's own page. */
export const DOCUMENTS = "persist:documents";
