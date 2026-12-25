/**
 * The web's only service worker. Firebase messaging is handed this
 * registration (`src/lib/push/firebase.ts`), so no Firebase code lives here.
 * A click routes from `data.link` only, never `fcmOptions.link` or
 * `notification.click_action`, which a crafted message could set.
 */

// A copy of `isProductPath(value, [])` from `@app/types`, since a
// worker imports nothing. `tests/push-sw.test.ts` keeps the two in step.
const PRODUCT_PATH =
  /^\/(?:[A-Za-z0-9._~!$&'()*+,;=:@/-]|%[0-9A-Fa-f]{2})*(?:\?(?:[A-Za-z0-9._~!$&'()*+,;=:@/?-]|%[0-9A-Fa-f]{2})*)?(?:#(?:[A-Za-z0-9._~!$&'()*+,;=:@/?-]|%[0-9A-Fa-f]{2})*)?$/;
const DANGEROUS_ESCAPE = /%(?:2f|5c|0[0-9a-f]|1[0-9a-f]|7f|25)/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INBOX = "/notifications";
const RECEIPT_TIMEOUT_MS = 10_000;

function productPath(value) {
  if (typeof value !== "string") return false;
  if (!PRODUCT_PATH.test(value) || value.startsWith("//") || DANGEROUS_ESCAPE.test(value))
    return false;
  const path = value.split(/[?#]/, 1)[0] ?? "";
  return !path
    .split("/")
    .slice(1)
    .some((segment) => segment === "." || segment === "..");
}

const installationId = new URL(self.location.href).searchParams.get("installation");

function receipt(notificationId, action, body) {
  if (!UUID.test(notificationId ?? "") || !UUID.test(installationId ?? "")) return undefined;
  return self
    .fetch(`/api/v1/notifications/${notificationId}/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...body, installationId }),
      credentials: "same-origin",
      signal: AbortSignal.timeout(RECEIPT_TIMEOUT_MS),
    })
    .catch(() => undefined);
}

function payloadOf(event) {
  try {
    const payload = event.data?.json();
    return payload && typeof payload === "object" ? payload : {};
  } catch {
    return {};
  }
}

async function windows() {
  return self.clients.matchAll({ type: "window", includeUncontrolled: true });
}

async function onPush(event) {
  const payload = payloadOf(event);
  const data = payload.data && typeof payload.data === "object" ? payload.data : {};
  const notification =
    payload.notification && typeof payload.notification === "object" ? payload.notification : {};
  const notificationId = typeof data.notificationId === "string" ? data.notificationId : null;
  const link = typeof data.link === "string" ? data.link : null;
  await self.registration.showNotification(String(notification.title ?? ""), {
    body: String(notification.body ?? ""),
    icon: "/boardy.svg",
    // A push sent twice after a lease shows once.
    tag: notificationId ?? undefined,
    data: { notificationId, link },
  });
  for (const client of await windows())
    client.postMessage({ type: "push-received", notificationId });
  await receipt(notificationId, "delivered", {});
}

async function onClick(notification) {
  notification.close();
  const { notificationId = null, link = null } = notification.data ?? {};
  const target = new URL(productPath(link) ? link : INBOX, self.location.origin).href;
  const open = (await windows()).find(
    (client) => new URL(client.url).origin === self.location.origin,
  );
  let routed = false;
  if (open) {
    try {
      await open.focus();
      await open.navigate(target);
      routed = true;
    } catch {
      // A window this worker does not control cannot be navigated.
    }
  }
  if (!routed) await self.clients.openWindow(target);
  await receipt(notificationId, "opened", { channel: "push" });
}

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  event.waitUntil(onPush(event));
});

self.addEventListener("notificationclick", (event) => {
  event.waitUntil(onClick(event.notification));
});
