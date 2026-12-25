import { readFile } from "node:fs/promises";
import { HOUR } from "@app/utils/time";
import { app, Notification, autoUpdater as squirrel } from "electron";
import type { AppUpdater } from "electron-updater";
import { QUIET, UPDATES_FILE } from "./config";
import { words } from "./language";
import { type Release, releaseOf } from "./release";
import { refusalOf } from "./signature";

const LOOK_EVERY = 4 * HOUR;

/** The next version, fetched while the person works and put in place as they quit. */
export class Updates {
  /** `null` for a developer's run, which is no release. */
  release: Release | null = null;
  /** Whether a next version waits for the app to quit. */
  ready = false;
  #updater: AppUpdater | null = null;

  async begin(host: { changed(): void; restart(): void }): Promise<void> {
    if (!UPDATES_FILE) return;
    this.release = releaseOf(
      await readFile(UPDATES_FILE, "utf8").catch(() => null),
      process.platform,
    );
    host.changed();
    if (this.release === "unsigned") return;
    // Read once the windows are up, and by a signed app alone: no start waits for it.
    const { MacUpdater, NsisUpdater } = await import("electron-updater");
    const mac = process.platform === "darwin";
    const updater = mac ? new MacUpdater() : new NsisUpdater();
    this.#updater = updater;
    // Its own reader takes a file it could not read, and writes a command with the feed's words.
    if (updater instanceof NsisUpdater)
      updater.verifyUpdateCodeSignature = (publishers, file) =>
        refusalOf(file, publishers, app.getVersion());
    // A web installer fetches a second file, whose signature nothing reads.
    updater.disableWebInstaller = true;
    updater.logger = null;
    // It would send a number of its own for each machine, for good.
    updater.requestHeaders = { "x-user-staging-id": "none" };
    updater.updateConfigPath = UPDATES_FILE;
    updater.forceDevUpdateConfig = !app.isPackaged;
    // On a Mac it is the system that reads the signature, once the updater has fetched the file.
    (mac ? squirrel : updater).on("update-downloaded", () => {
      this.ready = true;
      host.changed();
      this.#announce(host.restart);
    });
    const look = async () => {
      // The one that waits is put in place first.
      if (!this.ready) await (await updater.checkForUpdates())?.downloadPromise;
    };
    // No network, or a file refused: the next look asks again.
    const tried = () => void look().catch(() => {});
    tried();
    setInterval(tried, LOOK_EVERY);
  }

  /** In place of a quit: the next version takes this one's, and starts. */
  install(): void {
    this.#updater?.quitAndInstall(true, true);
  }

  /** Held until clicked or closed: a collected one no longer hears its click. */
  #shown: Notification | null = null;
  #announce(restart: () => void): void {
    if (QUIET || !Notification.isSupported()) return;
    const { title, body } = words().update;
    this.#shown = new Notification({ title, body });
    this.#shown.on("click", restart);
    this.#shown.show();
  }
}
