import { describe, expect, it } from "bun:test";
import {
  CANARY_RUNS,
  type Canary,
  canaries,
  canaryFault,
  leaked,
  type PersonalClass,
} from "@app/testing/canary";
import { filesIn } from "@app/testing/files";
import { standInTransport, trackerSends } from "@app/testing/tracker";
import { describeError } from "@app/utils/describe-error";
import { BunClient, defaultStackParser } from "@sentry/bun";
import { logRecord } from "../../../src/common/logger";
import { trackerOptions } from "../../../src/integrations/sentry";

/**
 * Every way data leaves the API, classed: each `integrations/` folder read from disk, and
 * the log. An exit handed free text runs the canaries and must let out no class it does not
 * carry. An exit whose payload its own types build says what it carries, for review.
 * Folders are read from disk because several vendor folders import no package.
 */

type Exit =
  | { carries: readonly PersonalClass[]; send: (canary: Canary) => unknown }
  | { typed: string }
  | { none: string };

/** A real SDK client built from the API's options, sending to a stand-in. */
const vendor = standInTransport();
const tracker = new BunClient({
  ...trackerOptions({ dsn: "https://k@o.invalid/1", environment: "test", sampleRate: 1 }),
  stackParser: defaultStackParser,
  transport: vendor.transport,
  integrations: [],
});

export const EXITS: Record<string, Exit> = {
  log: {
    carries: [],
    send: ({ record }) => {
      const { error, fields } = canaryFault(record);
      return logRecord("error", "a canary's fault", { ...describeError(error), ...fields });
    },
  },
  sentry: { carries: [], send: (canary) => trackerSends(tracker, vendor.sent, canary) },
  "ai-assemblyai": {
    typed: "a recording and its language, the content a person sent for its task",
  },
  "ai-dev": { none: "the local stand-in answers in process and sends nothing" },
  "ai-openai-compatible": { typed: "a task's material, its prompt" },
  apple: { typed: "the authorization code of a sign-in, Apple's own, exchanged once" },
  fcm: { typed: "a device's token and a notification's words, a person's own" },
  fontsource: {
    typed:
      "the name of a font family a screen links, as a slug, asked of a public package host for its files: nothing else of the screen, nothing of a visitor's",
  },
  github: {
    typed:
      "the authorization code of a sign-in, GitHub's own, exchanged once, then its access token",
  },
  google: { typed: "the authorization code of a sign-in, Google's own, exchanged once" },
  "id-tokens": { none: "fetches the providers' public keys" },
  "headless-browser": {
    none: "nothing: each page it draws is answered by the screens' own resolver, any other request aborted",
  },
  "object-storage": { typed: "an object a person stored, under its organization's key" },
  "pg-boss": { none: "our own database" },
  posthog: { typed: "an event of ANALYTICS_EVENTS, its properties declared, the internal id" },
  resend: { typed: "an email: its recipient's address and its words" },
  runner: {
    typed:
      "what a person asks their own hosted agent, the pages they pasted, the one-time code of its sign-in and its link's token for a turn, under a fingerprint of their id",
  },
  "site-icon": {
    typed:
      "the address of a site a person typed for its icon, or of a file a screen names on another site, asked for the renderer: a public name, nothing of the person's beyond that address",
  },
};

/** The folders of `integrations/` no exit classes, and the classes naming no folder. */
export function unclassed(folders: readonly string[], exits: Record<string, Exit>): string[] {
  const named = new Set(Object.keys(exits).filter((name) => name !== "log"));
  return [
    ...folders.filter((folder) => !named.has(folder)).map((folder) => `${folder}: unclassed`),
    ...[...named].filter((name) => !folders.includes(name)).map((name) => `${name}: no folder`),
  ];
}

/** Each canary's value an exit let out though its class is not one it carries. */
async function leaks(exit: Exit): Promise<string[]> {
  if (!("send" in exit)) return [];
  const found: string[] = [];
  for (const canary of canaries())
    for (const secret of leaked(await exit.send(canary), canary.secrets, exit.carries))
      found.push(`${secret.kind} ${secret.value}`);
  return found;
}

const FOLDERS = [
  ...new Set(
    (await filesIn("apps/api/src/integrations/*/*.ts")).map((file) => file.split("/")[4] ?? ""),
  ),
];

describe("every way out of the API is classed, and lets out what it carries alone", () => {
  it("classes each folder of integrations/, and nothing else", () => {
    expect(FOLDERS.length).toBeGreaterThan(0);
    expect(unclassed(FOLDERS, EXITS)).toEqual([]);
  });

  it("refuses a folder no exit classes, and an exit naming no folder", () => {
    expect(unclassed([...FOLDERS, "planted-vendor"], { ...EXITS, gone: { none: "x" } })).toEqual([
      "planted-vendor: unclassed",
      "gone: no folder",
    ]);
  });

  for (const [name, exit] of Object.entries(EXITS).filter(
    (entry): entry is [string, Extract<Exit, { send: unknown }>] => "send" in entry[1],
  ))
    it(`lets out of ${name} no value of a class it does not carry, over ${CANARY_RUNS} canaries`, async () => {
      expect(await leaks(exit)).toEqual([]);
    });

  it("refuses an exit that lets a record out whole, and one that cuts the URLs alone", async () => {
    expect((await leaks({ carries: [], send: ({ record }) => record })).length).toBeGreaterThan(0);
    // The error tracker before the audit: queries cut, but credentials written as text
    // (a cookie header, a URL's password) let through.
    const cutUrls = ({ record }: Canary) =>
      JSON.parse(
        JSON.stringify(record)
          .replace(/\?[^"\s]*/g, "")
          .replace(/[^\s"]+@example\.test/g, "[email]"),
      );
    expect(
      (await leaks({ carries: [], send: cutUrls })).some((leak) => leak.startsWith("credential")),
    ).toBe(true);
  });
});
