import { describe, expect, it } from "bun:test";
import { isProductPath } from "@app/types";
import fc from "fast-check";

/** Runs the worker in a scope of its own. The end-to-end spec registers it in a real browser. */

const ORIGIN = "https://product.test";
const INSTALLATION = "11111111-1111-4111-8111-111111111111";
const NOTIFICATION = "22222222-2222-4222-8222-222222222222";
const SOURCE = await Bun.file(new URL("../public/push-sw.js", import.meta.url)).text();

type Listener = (event: unknown) => void;

function worker({ windows = [] as FakeWindow[] } = {}) {
  const listeners = new Map<string, Listener>();
  const shown: { title: string; options: Record<string, unknown> }[] = [];
  const opened: string[] = [];
  const posted: { url: string; body: unknown }[] = [];
  const scope = {
    location: new URL(`${ORIGIN}/push-sw.js?installation=${INSTALLATION}`),
    addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
    skipWaiting: () => Promise.resolve(),
    registration: {
      showNotification: async (title: string, options: Record<string, unknown>) => {
        shown.push({ title, options });
      },
    },
    clients: {
      claim: () => Promise.resolve(),
      matchAll: async () => windows,
      openWindow: async (url: string) => {
        opened.push(url);
        return null;
      },
    },
    fetch: async (url: string, init: { body: string }) => {
      posted.push({ url, body: JSON.parse(init.body) });
      return new Response(null, { status: 204 });
    },
  };
  new Function("self", SOURCE)(scope);
  async function dispatch(type: string, event: Record<string, unknown>): Promise<void> {
    let work: Promise<unknown> = Promise.resolve();
    listeners.get(type)?.({ ...event, waitUntil: (promise: Promise<unknown>) => (work = promise) });
    await work;
  }
  return { dispatch, shown, opened, posted };
}

class FakeWindow {
  messages: unknown[] = [];
  navigated: string[] = [];
  readonly url: string;
  readonly controlled: boolean;
  constructor(url: string, controlled = true) {
    this.url = url;
    this.controlled = controlled;
  }
  postMessage(message: unknown) {
    this.messages.push(message);
  }
  async focus() {
    return this;
  }
  async navigate(url: string) {
    if (!this.controlled) throw new TypeError("not controlled");
    this.navigated.push(url);
    return this;
  }
}

function push(payload: unknown) {
  return { data: { json: () => payload } };
}

function click(data: unknown) {
  return { notification: { data, close: () => {} } };
}

describe("the push worker", () => {
  it("shows a push, tells the open windows, and marks it delivered for this installation", async () => {
    const open = new FakeWindow(`${ORIGIN}/fr/notifications`);
    const scope = worker({ windows: [open] });
    await scope.dispatch(
      "push",
      push({
        notification: { title: "Invitation reçue", body: "Acme vous invite." },
        data: { notificationId: NOTIFICATION, link: "/invitations/abc" },
      }),
    );
    expect(scope.shown).toEqual([
      {
        title: "Invitation reçue",
        options: {
          body: "Acme vous invite.",
          icon: "/boardy.svg",
          tag: NOTIFICATION,
          data: { notificationId: NOTIFICATION, link: "/invitations/abc" },
        },
      },
    ]);
    expect(open.messages).toEqual([{ type: "push-received", notificationId: NOTIFICATION }]);
    expect(scope.posted).toEqual([
      {
        url: `/api/v1/notifications/${NOTIFICATION}/delivered`,
        body: { installationId: INSTALLATION },
      },
    ]);
  });

  it("routes a click from data.link alone, never fcmOptions nor click_action", async () => {
    const scope = worker();
    // The worker keeps only the message's `data`.
    await scope.dispatch(
      "push",
      push({
        notification: { title: "t", click_action: "https://evil.example/" },
        fcmOptions: { link: "https://evil.example/" },
        data: { notificationId: NOTIFICATION, link: "/reports/42" },
      }),
    );
    await scope.dispatch("notificationclick", click(scope.shown[0]?.options.data));
    expect(scope.opened).toEqual([`${ORIGIN}/reports/42`]);
    expect(scope.posted.at(-1)).toEqual({
      url: `/api/v1/notifications/${NOTIFICATION}/opened`,
      body: { channel: "push", installationId: INSTALLATION },
    });
  });

  it("opens the inbox for a link off the origin or that is no path", async () => {
    for (const link of [
      "https://evil.example/",
      "//evil.example",
      "/\\evil.example",
      "/%2F%2Fevil.example",
      "javascript:alert(1)",
      "reports/42",
      42,
    ]) {
      const scope = worker();
      await scope.dispatch("notificationclick", click({ notificationId: NOTIFICATION, link }));
      expect({ link, opened: scope.opened }).toEqual({
        link,
        opened: [`${ORIGIN}/notifications`],
      });
    }
  });

  it("navigates an open window of the product rather than opening another", async () => {
    const open = new FakeWindow(`${ORIGIN}/fr/tableau-de-bord`);
    const scope = worker({ windows: [new FakeWindow("https://other.example/"), open] });
    await scope.dispatch("notificationclick", click({ notificationId: NOTIFICATION, link: "/" }));
    expect(open.navigated).toEqual([`${ORIGIN}/`]);
    expect(scope.opened).toEqual([]);
  });

  it("opens a window when the open one is not its to navigate", async () => {
    const scope = worker({ windows: [new FakeWindow(`${ORIGIN}/fr`, false)] });
    await scope.dispatch("notificationclick", click({ notificationId: NOTIFICATION, link: "/" }));
    expect(scope.opened).toEqual([`${ORIGIN}/`]);
  });

  it("sends no receipt for an id that is no UUID", async () => {
    const scope = worker();
    await scope.dispatch("push", push({ data: { notificationId: "../../admin", link: "/" } }));
    expect(scope.shown).toHaveLength(1);
    expect(scope.posted).toEqual([]);
  });

  it("routes exactly the links isProductPath() passes, its copy held to the original", async () => {
    // Weighted towards what a parser treats specially.
    const piece = fc.constantFrom(
      "/",
      "//",
      "\\",
      ".",
      "..",
      "%2f",
      "%5c",
      "%25",
      "%",
      ":",
      "@",
      "?",
      "#",
      "http:",
      "evil.example",
      "fr",
      "reports",
      "%00",
      " ",
    );
    const links = fc.sample(fc.array(piece, { maxLength: 6 }), { seed: 20261122, numRuns: 400 });
    for (const pieces of links) {
      const link = pieces.join("");
      const scope = worker();
      await scope.dispatch("notificationclick", click({ notificationId: NOTIFICATION, link }));
      const routed = scope.opened[0] !== `${ORIGIN}/notifications` || link === "/notifications";
      expect({ link, routed }).toEqual({ link, routed: isProductPath(link, []) });
    }
  });
});
