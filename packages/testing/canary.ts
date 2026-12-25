/**
 * Records holding every class of personal data, for the exits' tests of both
 * apps. Values are generated under a fixed seed rather than listed, so
 * unforeseen spellings are tried too.
 */
import fc from "fast-check";

export type PersonalClass = "address" | "credential" | "typed";

export interface Secret {
  value: string;
  kind: PersonalClass;
}

/** No redaction pattern reads these characters specially. */
const word = fc.stringMatching(/^[a-z]{6}[0-9]{4}[A-Z]{4}$/);

const SEED = 20261124;
export const CANARY_RUNS = 50;

export interface Canary {
  record: Record<string, unknown>;
  secrets: Secret[];
  /**
   * A typed word no text pattern can find. Only the event carries it, where
   * dropping request and person parts whole is the only defence.
   */
  unshaped: string;
}

const canaryOf = ([[user, token, password, cookie, typed, deep, unshaped], invitation]: [
  string[],
  string,
]): Canary => {
  const address = `${user}@example.test`;
  const jwt = `eyJhbGciOiJIUzI1NiJ9.eyJ${token}.${token}Sig`;
  let nested: Record<string, unknown> = { apiKey: `key${deep}` };
  for (let depth = 0; depth < 9; depth++) nested = { level: nested };
  return {
    record: {
      message: `sign-in of ${address} failed with Bearer ${token} at https://app.test/x?token=${token}Q`,
      encoded: `/next=%2Finvite%3Femail%3D${encodeURIComponent(address)}`,
      database: `postgres://app:${password}@db.internal:5432/app`,
      header: `cookie: session_token=${cookie}; theme=dark`,
      jwt,
      link: `https://app.test/fr/avis/${token}${password}${cookie}`,
      invited: `https://app.test/fr/invitations/${invitation}`,
      search: `https://app.test/admin/users?search=${typed}&limit=20`,
      nested,
      session: { token: `tok${token}` },
    },
    secrets: [
      { value: user ?? "", kind: "address" },
      { value: encodeURIComponent(address), kind: "address" },
      { value: token ?? "", kind: "credential" },
      { value: password ?? "", kind: "credential" },
      { value: cookie ?? "", kind: "credential" },
      { value: `key${deep}`, kind: "credential" },
      { value: invitation, kind: "credential" },
      { value: typed ?? "", kind: "typed" },
      { value: unshaped ?? "", kind: "typed" },
    ],
    unshaped: unshaped ?? "",
  };
};

export function canaries(): Canary[] {
  return fc
    .sample(fc.tuple(fc.tuple(word, word, word, word, word, word, word), fc.uuid()), {
      seed: SEED,
      numRuns: CANARY_RUNS,
    })
    .map(canaryOf);
}

/** The free text goes in an error, since a log's message is a constant. */
export function canaryFault(record: Record<string, unknown>): {
  error: Error;
  fields: Record<string, unknown>;
} {
  const text = Object.values(record)
    .filter((value): value is string => typeof value === "string")
    .join("\n");
  return {
    error: new Error(text, { cause: new Error(String(record.message)) }),
    fields: { session: record.session, nested: record.nested },
  };
}

/** The unshaped word sits in every request and person part a vendor must never receive. */
export function canaryEvent({ record, unshaped }: Canary): Record<string, unknown> {
  return {
    message: String(record.message),
    exception: { values: [{ type: "Error", value: canaryFault(record).error.message }] },
    breadcrumbs: [{ message: String(record.message), data: record }],
    extra: record,
    request: {
      method: "POST",
      url: String(record.search),
      data: { comment: `my diagnosis is ${unshaped}` },
      cookies: { theme: unshaped },
      headers: { "x-note": unshaped },
      query_string: `note=${unshaped}`,
      env: { REMOTE_ADDR: unshaped },
    },
    user: {
      id: "person-id",
      email: unshaped,
      username: unshaped,
      name: unshaped,
      ip_address: unshaped,
    },
  };
}

/** A Sentry 11 streamed span (`traceLifecycle: "stream"`). */
export function canarySpan(record: Record<string, unknown>): Record<string, unknown> {
  return {
    name: String(record.message),
    attributes: Object.fromEntries([
      ["url.full", { value: String(record.search), type: "string" }],
      ...Object.entries(record).map(([key, value]) => [key, { value, type: "string" }]),
    ]),
  };
}

/** Secrets of a class the exit does not carry. */
export function leaked(
  out: unknown,
  secrets: readonly Secret[],
  carries: readonly PersonalClass[],
): Secret[] {
  const text = JSON.stringify(out) ?? "";
  return secrets.filter(
    (secret) =>
      !carries.includes(secret.kind) && text.toLowerCase().includes(secret.value.toLowerCase()),
  );
}
