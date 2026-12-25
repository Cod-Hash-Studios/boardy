import type { BrowserContext } from "@playwright/test";
import { readDevices } from "./db";
import { expect, test } from "./fixtures";
import { paths, t } from "./helpers";

/**
 * Firebase's hosts are answered here, through the page's real CSP, so nothing
 * reaches Google.
 *
 * With Playwright 1.64.1, the headless shell reports `Notification.permission`
 * "denied" whatever is granted, so this spec runs the full Chromium. No
 * Chromium it drives has a push service, so the push manager is faked too.
 */

test.use({ channel: "chromium" });

// Refuses what Chrome refuses: no `userVisibleOnly`, or another application server key.
async function fakePushService(context: BrowserContext, vapidKey: string) {
  await context.addInitScript((configured: string) => {
    const keys: Record<string, ArrayBuffer> = {
      p256dh: Uint8Array.from({ length: 65 }, (_, index) => (index === 0 ? 4 : index)).buffer,
      auth: Uint8Array.from({ length: 16 }, (_, index) => index).buffer,
    };
    const expected = Uint8Array.from(
      atob(configured.replaceAll("-", "+").replaceAll("_", "/")),
      (character) => character.charCodeAt(0),
    );
    let held: PushSubscription | null = null;
    const subscription = {
      endpoint: "https://push.e2e.test/subscription",
      expirationTime: null,
      getKey: (name: string) => keys[name] ?? null,
      unsubscribe: async () => {
        held = null;
        return true;
      },
    } as unknown as PushSubscription;
    PushManager.prototype.subscribe = async (options?: PushSubscriptionOptionsInit) => {
      if (options?.userVisibleOnly !== true)
        throw new DOMException("userVisibleOnly is required", "NotAllowedError");
      const given = options.applicationServerKey;
      const bytes =
        typeof given === "string" || !given
          ? new Uint8Array()
          : ArrayBuffer.isView(given)
            ? new Uint8Array(given.buffer, given.byteOffset, given.byteLength)
            : new Uint8Array(given);
      if (bytes.length !== expected.length || bytes.some((byte, index) => byte !== expected[index]))
        throw new DOMException("another application server key", "InvalidAccessError");
      held = subscription;
      return subscription;
    };
    PushManager.prototype.getSubscription = async () => held;
  }, vapidKey);
}

async function fakeFirebase(context: BrowserContext) {
  const seen = { fid: "", registrations: [] as string[], ownWorker: 0 };
  await context.route("https://firebaseinstallations.googleapis.com/**", async (route) => {
    const body = route.request().postDataJSON() as { fid?: string } | null;
    seen.fid = body?.fid ?? seen.fid;
    await route.fulfill({
      json: {
        name: `projects/e2e-push/installations/${seen.fid}`,
        fid: seen.fid,
        refreshToken: "e2e-refresh-token",
        authToken: { token: "e2e-auth-token", expiresIn: "604800s" },
      },
    });
  });
  await context.route("https://fcmregistrations.googleapis.com/**", async (route) => {
    seen.registrations.push(route.request().method());
    await route.fulfill({ json: { name: `projects/e2e-push/registrations/${seen.fid}` } });
  });
  // Firebase registers a worker of its own only when it is handed none.
  context.on("request", (request) => {
    if (request.url().includes("/firebase-messaging-sw.js")) seen.ownWorker += 1;
  });
  return seen;
}

test("push turned on in this browser registers its device, and signing out deletes it", async ({
  page,
  context,
  account,
}) => {
  const firebase = await fakeFirebase(context);
  const config = await page.request.get("/api/v1/config");
  const vapidKey = (await config.json()).data.push.web.vapidKey as string;
  await fakePushService(context, vapidKey);
  await context.grantPermissions(["notifications"]);
  await page.goto(paths.fr.notificationSettings);

  const toggle = page.getByRole("switch", {
    name: t("fr", "notifications.preferences.push.label"),
  });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect(page.getByText(t("fr", "notifications.preferences.push.on"))).toBeVisible();

  await expect
    .poll(() => readDevices(account.userId))
    .toEqual([
      {
        installationId: expect.stringMatching(/^[0-9a-f-]{36}$/),
        fid: firebase.fid,
        platform: "web",
      },
    ]);
  expect(firebase.fid).not.toBe("");
  expect(firebase.registrations).toEqual(["POST"]);
  expect(firebase.ownWorker).toBe(0);

  // The person's menu stands in the app, under the settings.
  await page.goto(paths.fr.dashboard);
  await page.getByRole("button", { name: t("fr", "common.nav.account") }).click();
  await page.getByRole("menuitem", { name: t("fr", "common.signOut") }).click();
  await expect(page).toHaveURL(/\/fr$/);
  expect(await readDevices(account.userId)).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem("push-device"))).toBeNull();
  expect(
    await page.evaluate(
      async () => (await navigator.serviceWorker.getRegistration("/")) === undefined,
    ),
  ).toBe(true);
  expect(firebase.registrations).toEqual(["POST", "DELETE"]);
});
