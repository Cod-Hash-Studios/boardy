import { nativeTheme } from "electron";
import { ORIGIN } from "./config";
import { isPresetCookie } from "./guards";
import { documentsSession } from "./hardening";

/**
 * Whether the windows are of glass, the desktop seen through them: on a Mac alone, while the
 * documents' theme is the glass one and the person has not asked the system for less transparency.
 */
export class Glass {
  on = false;

  /** Reads it once before the first window, then follows it. */
  async begin(changed: () => void): Promise<void> {
    if (process.platform !== "darwin") return;
    const { cookies } = documentsSession();
    const read = async () => {
      const kept = await cookies.get({ url: ORIGIN }).catch(() => []);
      const on =
        !nativeTheme.prefersReducedTransparency &&
        kept.some((cookie) => isPresetCookie(cookie, ORIGIN) && cookie.value === "glass");
      if (on === this.on) return;
      this.on = on;
      changed();
    };
    cookies.on("changed", (_event, cookie) => {
      if (isPresetCookie(cookie, ORIGIN)) void read();
    });
    nativeTheme.on("updated", () => void read());
    await read();
  }
}
