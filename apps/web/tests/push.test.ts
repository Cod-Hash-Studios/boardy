import { afterEach, describe, expect, it } from "bun:test";
import type { DeviceDTO } from "@app/types/modules/notifications/dto";
import {
  disablePush,
  enablePush,
  forgetPush,
  PUSH_DEVICE_KEY,
  type PushMessaging,
  pushPermission,
  refreshPush,
  type WebPushKeys,
} from "@/lib/push/push";
import { type ApiCall, installApi } from "./helpers/api";

/** The browser's push API and Firebase's messaging are replaced at their boundary. */

const KEYS: WebPushKeys = {
  apiKey: "web-api-key",
  projectId: "app-push",
  messagingSenderId: "1234567890",
  appId: "1:1234567890:web:abc",
  vapidKey: "BPublicVapidKey",
};
const INSTALLATION = "11111111-1111-4111-8111-111111111111";
const ME = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PREVIOUS = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

type Permission = NotificationPermission;

function browser(permission: Permission, { answer = permission as Permission } = {}) {
  const events: string[] = [];
  let ready!: (registration: ServiceWorkerRegistration) => void;
  const readiness = new Promise<ServiceWorkerRegistration>((resolve) => {
    ready = resolve;
  });
  const registration = {
    active: { scriptURL: "http://localhost:3000/push-sw.js?installation=x" },
    pushManager: {
      getSubscription: async () => ({
        unsubscribe: async () => {
          events.push("unsubscribe");
          return true;
        },
      }),
    },
    unregister: async () => {
      events.push("unregister worker");
      return true;
    },
  } as unknown as ServiceWorkerRegistration;
  const notification = {
    permission,
    requestPermission: async () => {
      events.push("ask");
      notification.permission = answer;
      return answer;
    },
  };
  Object.assign(window, { Notification: notification, PushManager: class {} });
  Object.assign(globalThis, { Notification: notification });
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      register: async (url: string) => {
        events.push(`register worker ${url}`);
        // Active only later, so the registration is handed on once ready.
        queueMicrotask(() => ready(registration));
        return { installing: {} };
      },
      get ready() {
        return readiness;
      },
      getRegistration: async () => registration,
    },
  });
  return { events, registration };
}

function firebase(events: string[]) {
  const handed: ServiceWorkerRegistration[] = [];
  const messaging: PushMessaging = {
    register: async (keys, worker) => {
      events.push(`firebase register ${keys.vapidKey}`);
      handed.push(worker);
      return "fid-of-this-browser";
    },
    unregister: async () => {
      events.push("firebase unregister");
    },
  };
  let loads = 0;
  const load = async () => {
    loads += 1;
    return messaging;
  };
  return { load, handed, loads: () => loads };
}

function deviceApi() {
  const calls: ApiCall[] = [];
  installApi({
    "PUT /api/v1/devices/{installationId}": (call) => {
      calls.push(call);
      const device: DeviceDTO = {
        installationId: call.path.split("/").at(-1) ?? "",
        platform: "web",
        appVersion: null,
        lastSeenAt: "2026-11-22T00:00:00.000Z",
      };
      return { data: { data: device } };
    },
    "DELETE /api/v1/devices/{installationId}": (call) => {
      calls.push(call);
      return { data: null };
    },
  });
  return calls;
}

afterEach(() => {
  localStorage.clear();
  for (const name of ["Notification", "PushManager"]) {
    Reflect.deleteProperty(window, name);
    Reflect.deleteProperty(globalThis, name);
  }
  Reflect.deleteProperty(navigator, "serviceWorker");
});

describe("a signed-in page load", () => {
  it("registers again while push is on here and allowed, through our worker once ready", async () => {
    const { events, registration } = browser("granted");
    const sdk = firebase(events);
    const calls = deviceApi();
    localStorage.setItem(PUSH_DEVICE_KEY, `${ME}:${INSTALLATION}`);

    await refreshPush(KEYS, ME, sdk.load);

    expect(events).toEqual([
      `register worker /push-sw.js?installation=${INSTALLATION}`,
      "firebase register BPublicVapidKey",
    ]);
    expect(sdk.handed).toEqual([registration]);
    expect(calls.map(({ route, path, body }) => ({ route, path, body }))).toEqual([
      {
        route: "PUT /api/v1/devices/{installationId}",
        path: `/api/v1/devices/${INSTALLATION}`,
        body: { fid: "fid-of-this-browser", platform: "web", appVersion: null },
      },
    ]);
  });

  it("registers nothing for the next person on this browser, and takes the last one's push down", async () => {
    // The session ended without a sign-out on this page: expired, revoked or banned.
    const { events } = browser("granted");
    const sdk = firebase(events);
    const calls = deviceApi();
    localStorage.setItem(PUSH_DEVICE_KEY, `${PREVIOUS}:${INSTALLATION}`);

    await refreshPush(KEYS, ME, sdk.load);

    expect(calls).toEqual([]);
    expect(sdk.loads()).toBe(0);
    expect(events).toEqual(["unsubscribe", "unregister worker"]);
    expect(localStorage.getItem(PUSH_DEVICE_KEY)).toBeNull();
  });

  for (const [why, permission, stored] of [
    ["push was never turned on here", "granted", false],
    ["the permission was taken back", "denied", true],
    ["the permission was never answered", "default", true],
  ] as const)
    it(`does nothing when ${why}: no prompt, no worker, no Firebase`, async () => {
      const { events } = browser(permission);
      const sdk = firebase(events);
      deviceApi();
      if (stored) localStorage.setItem(PUSH_DEVICE_KEY, `${ME}:${INSTALLATION}`);

      await refreshPush(KEYS, ME, sdk.load);

      expect(events).toEqual([]);
      expect(sdk.loads()).toBe(0);
    });
});

describe("the switch turned on", () => {
  it("asks the permission first, then registers and uploads the device", async () => {
    const { events } = browser("default", { answer: "granted" });
    const sdk = firebase(events);
    const calls = deviceApi();

    expect(await enablePush(KEYS, ME, sdk.load)).toBe("granted");

    expect(events[0]).toBe("ask");
    const [owner, installation] = localStorage.getItem(PUSH_DEVICE_KEY)?.split(":") ?? [];
    expect(owner).toBe(ME);
    expect(installation).toMatch(/^[0-9a-f-]{36}$/);
    expect(calls.map((call) => call.path)).toEqual([`/api/v1/devices/${installation}`]);
  });

  it("shares one registration with a page load's in flight", async () => {
    // Firebase keeps one `onRegistered` handler, so concurrent registrations would lose an FID.
    const { events } = browser("granted");
    const sdk = firebase(events);
    const calls = deviceApi();
    localStorage.setItem(PUSH_DEVICE_KEY, `${ME}:${INSTALLATION}`);

    const [, answer] = await Promise.all([
      refreshPush(KEYS, ME, sdk.load),
      enablePush(KEYS, ME, sdk.load),
    ]);

    expect(answer).toBe("granted");
    expect(events.filter((event) => event.startsWith("firebase register"))).toHaveLength(1);
    expect(calls.map((call) => call.path)).toEqual([`/api/v1/devices/${INSTALLATION}`]);
  });

  it("stops at a refusal: nothing registered, nothing stored", async () => {
    const { events } = browser("default", { answer: "denied" });
    const sdk = firebase(events);
    const calls = deviceApi();

    expect(await enablePush(KEYS, ME, sdk.load)).toBe("denied");

    expect(events).toEqual(["ask"]);
    expect(sdk.loads()).toBe(0);
    expect(calls).toEqual([]);
    expect(localStorage.getItem(PUSH_DEVICE_KEY)).toBeNull();
  });

  it("says a browser without push plainly, asking nothing", async () => {
    deviceApi();
    expect(pushPermission()).toBe("unsupported");
    expect(await enablePush(KEYS, ME, firebase([]).load)).toBe("unsupported");
  });
});

describe("push turned off, by the switch or before a sign-out", () => {
  it("unregisters at FCM, deletes the device, then the subscription and our worker", async () => {
    const { events } = browser("default", { answer: "granted" });
    const sdk = firebase(events);
    const calls = deviceApi();
    await enablePush(KEYS, ME, sdk.load);
    const installation = localStorage.getItem(PUSH_DEVICE_KEY)?.split(":")[1];
    events.length = 0;

    await disablePush(KEYS);

    expect(events).toEqual(["firebase unregister", "unsubscribe", "unregister worker"]);
    expect(calls.at(-1)?.route).toBe("DELETE /api/v1/devices/{installationId}");
    expect(calls.at(-1)?.path).toBe(`/api/v1/devices/${installation}`);
    expect(localStorage.getItem(PUSH_DEVICE_KEY)).toBeNull();
  });

  it("takes push down here before a sign-out even when the device's deletion fails", async () => {
    const { events } = browser("granted");
    installApi({
      "DELETE /api/v1/devices/{installationId}": () => ({
        error: { status: 503, code: "SERVICE_UNAVAILABLE", message: "unavailable" },
      }),
    });
    localStorage.setItem(PUSH_DEVICE_KEY, `${ME}:${INSTALLATION}`);

    await forgetPush();

    expect(events).toEqual(["unsubscribe", "unregister worker"]);
    expect(localStorage.getItem(PUSH_DEVICE_KEY)).toBeNull();
  });

  it("sends nothing from a browser where push was never on", async () => {
    const { events } = browser("granted");
    const calls = deviceApi();
    await disablePush(KEYS);
    expect(events).toEqual([]);
    expect(calls).toEqual([]);
  });
});
