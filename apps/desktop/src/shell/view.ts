import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { protocol, session, WebContentsView } from "electron";
import { PAGE } from "../hardening";
import { type Command, commandSchema } from "./contract";

const SCHEME = "boardy-shell";
const SHELL_PAGE = `${SCHEME}://shell/index.html`;
/** In memory: the shell keeps nothing, and shares nothing with a document. */
const PARTITION = "shell";

const FILES: Readonly<Record<string, string>> = {
  "index.html": "text/html; charset=utf-8",
  "shell.css": "text/css; charset=utf-8",
  "cursors.css": "text/css; charset=utf-8",
  "shell.js": "text/javascript; charset=utf-8",
};

const POLICY =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** Before `ready`: the shell is served by a scheme of its own, never from `file:`. */
export function declareShell(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true } },
  ]);
}

export function serveShell(): void {
  const shell = session.fromPartition(PARTITION);
  shell.setPermissionRequestHandler((_page, _permission, answer) => answer(false));
  shell.setPermissionCheckHandler(() => false);
  shell.protocol.handle(SCHEME, async ({ url }) => {
    const name = new URL(url).pathname.slice(1);
    const type = FILES[name];
    if (!type) return new Response(null, { status: 404 });
    return new Response(await readFile(join(import.meta.dirname, "shell", name)), {
      headers: { "content-type": type, "content-security-policy": POLICY },
    });
  });
}

export function shellView(act: (command: Command) => void): WebContentsView {
  const view = new WebContentsView({
    webPreferences: {
      ...PAGE,
      partition: PARTITION,
      preload: join(import.meta.dirname, "shell", "preload.cjs"),
    },
  });
  // The document shows under the palette.
  view.setBackgroundColor("#00000000");
  const page = view.webContents;
  page.on("will-frame-navigate", (event) => event.preventDefault());
  page.ipc.on("command", (event, said: unknown) => {
    if (event.senderFrame?.url !== SHELL_PAGE) return;
    const command = commandSchema.safeParse(said);
    if (command.success) act(command.data);
  });
  void page.loadURL(SHELL_PAGE);
  return view;
}
