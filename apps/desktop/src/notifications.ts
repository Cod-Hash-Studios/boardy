import { localePrefix } from "@app/types";
import type { NotificationDTO } from "@app/types/modules/notifications/dto";
import { MINUTE } from "@app/utils/time";
import { app, BaseWindow, Notification } from "electron";
import { emptyCache } from "./cache";
import { QUIET } from "./config";
import { locale } from "./language";
import { News } from "./news";
import { follow, unread } from "./product";

/** Held until clicked or closed: a collected one no longer hears its click. */
const shown = new Set<Notification>();

/** Asks the product for its unread notifications each minute, and shows the new ones. */
export function announce(open: (path: string) => void): void {
  const news = new News();
  const show = (notification: NotificationDTO) => {
    const native = new Notification({ title: notification.title, body: notification.body });
    shown.add(native);
    native.on("close", () => shown.delete(native));
    native.on("click", () => {
      shown.delete(native);
      void follow(notification).then(() => open(localePrefix(locale()) + notification.link));
    });
    native.show();
  };
  const look = async () => {
    const answer = await unread();
    // What came during an outage is still news after it.
    if (answer === null) return;
    // The session may have ended elsewhere, or while the app was closed.
    if (answer === "signed-out") void emptyCache();
    const now = answer === "signed-out" ? null : answer;
    app.setBadgeCount(now?.length ?? 0);
    const fresh = news.look(now);
    // Someone in the app sees the bell.
    if (QUIET || BaseWindow.getFocusedWindow() || !Notification.isSupported()) return;
    for (const notification of fresh) show(notification);
  };
  void look();
  setInterval(() => void look(), MINUTE);
}
