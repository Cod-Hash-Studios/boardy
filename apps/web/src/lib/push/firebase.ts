import { type FirebaseApp, getApps, initializeApp } from "@firebase/app";
import {
  getMessaging,
  isSupported,
  type Messaging,
  onRegistered,
  register,
  unregister,
} from "@firebase/messaging";
import type { PushMessaging, WebPushKeys } from "./push";

/**
 * The one importer of Firebase messaging, loaded by `./push.ts` only once push is on.
 * The address is the Firebase Installation ID, never the deprecated token.
 * `register()` always gets our worker, so Firebase registers no worker of its own.
 * Call it only once permission is granted, or it asks for it itself.
 */

function messagingOf(keys: WebPushKeys): Messaging {
  const app: FirebaseApp =
    getApps()[0] ??
    initializeApp({
      apiKey: keys.apiKey,
      projectId: keys.projectId,
      messagingSenderId: keys.messagingSenderId,
      appId: keys.appId,
    });
  return getMessaging(app);
}

/**
 * Firebase keeps one `onRegistered` handler, so a handler per call would lose the FID to a second
 * `register()` in flight. One handler is set once, and each call reads it after `register()` resolves.
 */
let registeredFid: string | null = null;
let listening: Messaging | null = null;

export const firebaseMessaging: PushMessaging = {
  async register(keys, worker) {
    if (!(await isSupported())) throw new Error("this browser cannot receive push through FCM");
    const messaging = messagingOf(keys);
    if (listening !== messaging) {
      onRegistered(messaging, (fid) => {
        registeredFid = fid;
      });
      listening = messaging;
    }
    await register(messaging, { vapidKey: keys.vapidKey, serviceWorkerRegistration: worker });
    if (registeredFid === null) throw new Error("FCM registered no installation id");
    return registeredFid;
  },
  async unregister(keys) {
    await unregister(messagingOf(keys));
    registeredFid = null;
  },
};
