import { afterEach, expect, it } from "bun:test";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { WebPushKeys } from "@/lib/push/push";
import { PushSwitch } from "@/modules/notifications/components/push-switch";
import { signedInCache } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

const KEYS: WebPushKeys = {
  apiKey: "web-api-key",
  projectId: "app-push",
  messagingSenderId: "1234567890",
  appId: "1:1234567890:web:abc",
  vapidKey: "BPublicVapidKey",
};
const t = messageOf();
const LABEL = t("notifications.preferences.push.label");

function pushBrowser(permission: NotificationPermission, answer: NotificationPermission) {
  const asked: string[] = [];
  const notification = {
    permission,
    requestPermission: async () => {
      asked.push("ask");
      notification.permission = answer;
      return answer;
    },
  };
  Object.assign(window, { Notification: notification, PushManager: class {} });
  Object.assign(globalThis, { Notification: notification });
  // Refused, so no registration is left in flight for the next file (`lib/push/push.ts` shares one).
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { register: () => Promise.reject(new Error("no worker in this test")) },
  });
  return asked;
}

afterEach(() => {
  localStorage.clear();
  for (const name of ["Notification", "PushManager"]) {
    Reflect.deleteProperty(window, name);
    Reflect.deleteProperty(globalThis, name);
  }
  Reflect.deleteProperty(navigator, "serviceWorker");
});

it("shows nothing while web push is not configured", () => {
  pushBrowser("default", "granted");
  renderWithProviders(<PushSwitch keys={null} />);
  expect(screen.queryByRole("switch")).toBeNull();
  expect(screen.queryByText(t("notifications.preferences.push.off"))).toBeNull();
});

it("asks the permission on the click alone, never as it renders", async () => {
  const asked = pushBrowser("default", "granted");
  renderWithProviders(<PushSwitch keys={KEYS} />, { queryClient: signedInCache() });
  const control = await screen.findByRole("switch", { name: LABEL });
  expect(control.getAttribute("aria-checked")).toBe("false");
  expect(asked).toEqual([]);

  await userEvent.click(control);

  expect(asked).toEqual(["ask"]);
});

it("says a refusal plainly, the switch unavailable", async () => {
  pushBrowser("default", "denied");
  renderWithProviders(<PushSwitch keys={KEYS} />, { queryClient: signedInCache() });
  await userEvent.click(await screen.findByRole("switch", { name: LABEL }));

  expect(await screen.findByText(t("notifications.preferences.push.blocked"))).not.toBeNull();
  expect(screen.getByRole("switch", { name: LABEL }).getAttribute("aria-disabled")).toBe("true");
});

it("says a browser that cannot receive push, asking nothing", async () => {
  renderWithProviders(<PushSwitch keys={KEYS} />, { queryClient: signedInCache() });
  expect(await screen.findByText(t("notifications.preferences.push.unsupported"))).not.toBeNull();
  expect(screen.getByRole("switch", { name: LABEL }).getAttribute("aria-disabled")).toBe("true");
});
