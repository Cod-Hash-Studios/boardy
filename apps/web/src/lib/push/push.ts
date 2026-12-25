import { registerDevice, removeDevice } from "@app/data/modules/notifications/service";
import type { PublicConfigDTO } from "@app/types/modules/auth/dto";
import { SECOND } from "@app/utils/time";
import { reportError } from "@/lib/observability";

/**
 * Push in this browser: our worker, Firebase's registration through it, and the device the API sends to.
 * Firebase loads only once the person turned push on. Only `enablePush()`, from a click, asks permission.
 */

export type WebPushKeys = NonNullable<PublicConfigDTO["push"]["web"]>;

/** The boundary of Firebase messaging, implemented by `./firebase.ts`. */
export interface PushMessaging {
  /** Registers through `worker`, which receives every push, and resolves to the FID. */
  register(keys: WebPushKeys, worker: ServiceWorkerRegistration): Promise<string>;
  unregister(keys: WebPushKeys): Promise<void>;
}

export type LoadMessaging = () => Promise<PushMessaging>;

const loadFirebase: LoadMessaging = async () => (await import("./firebase")).firebaseMessaging;

/**
 * Holds `<userId>:<installationId>` while push is on here. The owner is stored because a session
 * can end without a sign-out, and the next person must never reuse the last one's installation.
 */
export const PUSH_DEVICE_KEY = "push-device";

/** The only worker the web registers (`public/push-sw.js`). */
export const PUSH_WORKER = "/push-sw.js";

/** Bounds Firebase's unregistration, which has no deadline of its own. */
const UNREGISTER_WAIT_MS = 3 * SECOND;

export type PushPermission = NotificationPermission | "unsupported";

export function pushPermission(): PushPermission {
  if (
    typeof window === "undefined" ||
    !("Notification" in window) ||
    !("PushManager" in window) ||
    !("serviceWorker" in navigator)
  )
    return "unsupported";
  return Notification.permission;
}

/** Turned on here by `userId`, and still allowed. */
export function pushIsOn(userId: string): boolean {
  return pushPermission() === "granted" && storedInstallation(userId) !== null;
}

function storedDevice(): { owner: string; installationId: string } | null {
  let value: string | null;
  try {
    value = localStorage.getItem(PUSH_DEVICE_KEY);
  } catch {
    return null;
  }
  const [owner, installationId, ...rest] = value?.split(":") ?? [];
  return owner && installationId && rest.length === 0 ? { owner, installationId } : null;
}

/** `null` when there is none, or it is another person's. */
function storedInstallation(userId: string): string | null {
  const device = storedDevice();
  return device?.owner === userId ? device.installationId : null;
}

/** Kept for the sign-out's unregistration. */
let loaded: PushMessaging | null = null;

/** A page load and the switch share one registration in flight. */
let registering: Promise<void> | null = null;

function registerBrowser(
  keys: WebPushKeys,
  installationId: string,
  load: LoadMessaging,
): Promise<void> {
  registering ??= registerOnce(keys, installationId, load).finally(() => {
    registering = null;
  });
  return registering;
}

async function registerOnce(
  keys: WebPushKeys,
  installationId: string,
  load: LoadMessaging,
): Promise<void> {
  // The receipts name the installation id. Firebase must get an active worker, or it registers its own.
  await navigator.serviceWorker.register(`${PUSH_WORKER}?installation=${installationId}`, {
    scope: "/",
  });
  const worker = await navigator.serviceWorker.ready;
  const messaging = await load();
  loaded = messaging;
  const fid = await messaging.register(keys, worker);
  await registerDevice(installationId, { fid, platform: "web", appVersion: null });
}

/**
 * Call it from a click. Permission is asked before any wait, so the click's activation holds.
 * Resolves to `"granted"` once the device is uploaded, and throws on failure.
 */
export async function enablePush(
  keys: WebPushKeys,
  userId: string,
  load: LoadMessaging = loadFirebase,
): Promise<PushPermission> {
  if (pushPermission() === "unsupported") return "unsupported";
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission;
  const installationId = storedInstallation(userId) ?? crypto.randomUUID();
  localStorage.setItem(PUSH_DEVICE_KEY, `${userId}:${installationId}`);
  try {
    await registerBrowser(keys, installationId, load);
  } catch (error) {
    localStorage.removeItem(PUSH_DEVICE_KEY);
    throw error;
  }
  return "granted";
}

/**
 * Registers again on a signed-in page load while push is on here. The browser may have rotated its
 * subscription with no page open, and our worker has no Firebase to register it again.
 */
export async function refreshPush(
  keys: WebPushKeys,
  userId: string,
  load: LoadMessaging = loadFirebase,
): Promise<void> {
  const device = storedDevice();
  if (device && device.owner !== userId) {
    // Left by another person's session that ended without a sign-out.
    await clearPushHere();
    return;
  }
  const installationId = device?.installationId ?? null;
  if (installationId === null || pushPermission() !== "granted") return;
  try {
    await registerBrowser(keys, installationId, load);
  } catch (error) {
    reportError("push could not be registered again on this browser", error);
  }
}

/**
 * Runs while the session still holds. Each step is best-effort except the device deletion,
 * which the switch reports.
 */
export async function disablePush(keys: WebPushKeys | null): Promise<void> {
  const installationId = storedDevice()?.installationId ?? null;
  if (installationId === null) return;
  if (loaded && keys) {
    const unregistering = loaded.unregister(keys).catch((error: unknown) => {
      reportError("push could not be unregistered at FCM", error);
    });
    await Promise.race([
      unregistering,
      new Promise((done) => setTimeout(done, UNREGISTER_WAIT_MS)),
    ]);
  }
  await removeDevice(installationId);
  await clearPushHere();
}

/** Clears the key, the subscription and our worker, with no request to the API. */
export async function clearPushHere(): Promise<void> {
  try {
    localStorage.removeItem(PUSH_DEVICE_KEY);
  } catch {
    // No storage, so nothing was kept.
  }
  loaded = null;
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  const worker = await navigator.serviceWorker.getRegistration("/");
  if (!worker?.active?.scriptURL.includes(PUSH_WORKER)) return;
  await (await worker.pushManager.getSubscription())?.unsubscribe();
  await worker.unregister();
}

/** Runs before a sign-out. It never throws, so it never stops the sign-out. */
export async function forgetPush(): Promise<void> {
  try {
    await disablePush(lastKeys);
  } catch (error) {
    reportError("push could not be turned off before the sign-out", error);
    await clearPushHere().catch(() => undefined);
  }
}

/** The sign-out calls `forgetPush()` without keys, so they are kept here. */
let lastKeys: WebPushKeys | null = null;

export function rememberPushKeys(keys: WebPushKeys | null): void {
  lastKeys = keys;
}
