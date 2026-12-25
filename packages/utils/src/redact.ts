/**
 * Removes what a record may not carry, where it is written. Both apps' log
 * writers and error trackers pass through here, so a credential or an address
 * handed to them is never written.
 *
 * A field whose name marks a secret is replaced whole (`redactFields()`).
 * Free text no call site wrote, such as an error's message or stack, passes
 * `redactText()`. An error tracker's event passes `redactVendorEvent()`,
 * which adds the vendor's cuts on top of the same core.
 *
 * A field named `code` is kept: it is an error code, which records are
 * searched by. An OAuth code travels in a query, whose values are replaced.
 */

export const REDACTED = "[redacted]";
export const MASKED_EMAIL = "[email]";

/** Matched against the field's name lowercased with its separators removed. */
const SECRET_FRAGMENTS = [
  "authorization",
  "cookie",
  "password",
  "passwd",
  "secret",
  "token",
  "apikey",
  "credential",
  "privatekey",
  // A connection string holds its password.
  "dsn",
  // A signature, which a replay would reuse.
  "signature",
  "email",
];
/** Whole names only: as a fragment, `otp` would match `footprint`. */
const SECRET_NAMES = new Set(["otp"]);

export function isSecretKey(key: string): boolean {
  const name = key.toLowerCase().replace(/[^a-z0-9]/g, "");
  return SECRET_NAMES.has(name) || SECRET_FRAGMENTS.some((fragment) => name.includes(fragment));
}

/**
 * An email address, raw or percent-encoded, in any script. Loose on purpose:
 * a false positive masks a word, a false negative writes an address.
 */
const EMAIL = /[^\s@<>()[\]",;:]+(?:@|%40)[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.[\p{L}]{2,}/giu;

/** A query or fragment parameter, such as OAuth's `#code=…`: its name is kept, its value replaced. */
const QUERY_VALUE = /((?:[?&#]|%3F|%26|%23)[^\s=&#?"<>]+?(?:=|%3D))[^\s"'<>&#]*/gi;
/**
 * A URL's password. The address mask needs a dotted host, so it misses
 * `postgres://app:pw@localhost`.
 */
const USERINFO_PASSWORD = /(\/\/[^\s/@:]*:)[^\s/@]+@/g;
const COOKIE_HEADER = /((?:set-)?cookie"?\s*:\s*"?)[^\n"]*/gi;
/** Matches the scheme even when glued to the word before it. */
const SCHEME_CREDENTIAL = /(Bearer|Basic|Token)\s+[^\s"',;=:][^\s"',;]*/gi;
/** An agent link's token (`cb_`), pasted anywhere: in a body, a message or a URL. */
const AGENT_TOKEN = /cb_[A-Za-z0-9_-]{20,}/g;
/** A JWT, even when glued to the word before it. */
const JWT = /eyJ[\w-]*\.[\w-]+\.[\w-]+/g;
/**
 * A link's secret, which opens what it names to whoever holds it: a segment of a path of 24 random
 * bytes or more in base64url, or a signed payload and its signature. A capital, which fewer than
 * one secret in 10 million lacks, tells it from an id, a digest or a slug, which records are
 * searched by; a file's name is kept, for a stack frame's.
 */
const LINK_SECRET = /(?<=\/|%2[Ff])(?=[\w-]*[A-Z])[\w-]{32,}(?:\.[\w-]{43})?(?!\.?[\w-])/g;
/** An invitation's id, all its link holds: whoever has it learns the address it was mailed to. */
const INVITATION_ID = /(?<=invitations(?:\/|%2[Ff]))[0-9a-f-]{36}/g;
/** Skips names inside a path, so a stack frame like `/src/common/signatures.ts:40:3` keeps its line. */
const NAME_OUTSIDE_A_PATH = /(?<![\w/.-])([A-Za-z_][\w.-]*)"?\s*([=:])\s*/g;
/** The vendor's cut: it matches inside paths too and keeps no frame's line. */
const ANY_NAME = /([A-Za-z_][\w.-]*)"?\s*([=:])\s*/g;
const VALUE = /^(?:"[^"]*"|'[^']*'|[^\s"',;&]+)/;

/** Credentials come first, so the address mask never reads a URL's password as an address. */
const TEXT_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [AGENT_TOKEN, REDACTED],
  [USERINFO_PASSWORD, `$1${REDACTED}@`],
  [COOKIE_HEADER, `$1${REDACTED}`],
  [SCHEME_CREDENTIAL, `$1 ${REDACTED}`],
  [JWT, REDACTED],
  [EMAIL, MASKED_EMAIL],
  [QUERY_VALUE, `$1${REDACTED}`],
];

/**
 * Names are read one by one and a kept value is never consumed. Otherwise, in
 * `https://host/a?access_token: x`, `https` would swallow the name after it.
 */
function redactNamedValues(
  text: string,
  names: RegExp,
  named: (name: string, separator: string) => boolean,
): string {
  let out = "";
  let at = 0;
  for (const match of text.matchAll(names)) {
    const [whole, name = "", separator = ""] = match;
    if (match.index < at || !named(name, separator)) continue;
    const end = match.index + whole.length;
    const value = VALUE.exec(text.slice(end))?.[0] ?? "";
    out += `${text.slice(at, end)}${REDACTED}`;
    at = end + value.length;
  }
  return out + text.slice(at);
}

/**
 * Last of all: before, it would cut an address in two, or take a long secret's name for a link's
 * and leave the value beside it.
 */
function redactLinks(text: string): string {
  return text.replace(LINK_SECRET, REDACTED).replace(INVITATION_ID, REDACTED);
}

function redactValues(text: string): string {
  const masked = TEXT_PATTERNS.reduce(
    (out, [pattern, replacement]) => out.replace(pattern, replacement),
    text,
  );
  return redactNamedValues(masked, NAME_OUTSIDE_A_PATH, isSecretKey);
}

/** The one scrubber for free text no call site wrote, such as an error's message or stack. */
export function redactText(text: string): string {
  return redactLinks(redactValues(text));
}

/** Deeper than any real record. Past it a value is dropped rather than walked forever. */
const MAX_DEPTH = 8;

function walk(
  value: unknown,
  strings: (text: string) => string,
  depth: number,
  ancestors: Set<object>,
): unknown {
  if (typeof value === "string") return strings(value);
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Date) return value;
  // An Error's fields are not enumerable, so it is written as its message.
  if (value instanceof Error) return strings(redactText(value.message));
  // A cycle, not a value seen twice: an object two fields share is written in both.
  if (depth >= MAX_DEPTH || ancestors.has(value)) return REDACTED;
  ancestors.add(value);
  const out: unknown = Array.isArray(value)
    ? value.map((element) => walk(element, strings, depth + 1, ancestors))
    : Object.fromEntries(
        Object.entries(value).map(([key, field]) => [
          key,
          isSecretKey(key) ? REDACTED : walk(field, strings, depth + 1, ancestors),
        ]),
      );
  ancestors.delete(value);
  return out;
}

/**
 * A copy of `fields` safe for a log. A string a call site wrote is kept as is,
 * because its field's name already says what it holds.
 */
export function redactFields(fields: Record<string, unknown>): Record<string, unknown> {
  return walk(fields, (text) => text, 0, new Set()) as Record<string, unknown>;
}

/**
 * Stricter than `redactFields()`, because a vendor keeps data beyond our logs'
 * reach and its SDK gathers free text by itself. A request keeps only its
 * method and URL, a person only their `id`, and every string passes
 * `redactVendorText()`.
 */
export function redactVendorEvent<T extends object>(event: T): T {
  return walk(withoutPersonalParts(event), redactVendorText, 0, new Set()) as T;
}

/** What was asked, not what was sent. */
const REQUEST_KEPT = new Set(["method", "url"]);

function withoutPersonalParts(event: object): object {
  const out: Record<string, unknown> = { ...event };
  const request = out.request;
  if (request !== null && typeof request === "object")
    out.request = Object.fromEntries(
      Object.entries(request).filter(([key]) => REQUEST_KEPT.has(key)),
    );
  const user = out.user;
  if (user !== null && typeof user === "object")
    out.user = "id" in user && typeof user.id === "string" ? { id: user.id } : {};
  return out;
}

const URL_TAIL = /(?<=[^\s])(?:[?#]|%3F|%23)[^\s"'<>]*/gi;
/** A query parameter and the rest of its query, wherever it stands. */
const QUERY_PARAMETER = /(?:[?#&]|%3F|%23|%26)[\w.-]+(?:=|%3D)[^\s"'<>]*/gi;
/**
 * Parameters that carry what a person typed, cut even when bare
 * (`search=Jean`). Only after `=`, because `query: select …` is a failed
 * statement's text.
 */
const TYPED_PARAMETERS = new Set(["search", "q", "query", "term", "filter", "email"]);

/** The core scrubber, then the vendor's cuts: URL queries and typed parameters. */
export function redactVendorText(text: string): string {
  const cut = redactValues(text).replace(URL_TAIL, "").replace(QUERY_PARAMETER, "");
  return redactLinks(
    redactNamedValues(
      cut,
      ANY_NAME,
      (name, separator) =>
        isSecretKey(name) || (separator === "=" && TYPED_PARAMETERS.has(name.toLowerCase())),
    ),
  );
}

/**
 * Turns off everything the error tracker's SDK gathers by itself. Sentry 11
 * collects all of it by default and no longer reads `sendDefaultPii`.
 */
export function vendorDataCollection() {
  return {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
    graphQL: { document: false, variables: false },
    genAI: { inputs: false, outputs: false },
    mcp: { inputs: false, outputs: false },
    databaseQueryData: false,
    queues: false,
    stackFrameVariables: false,
  } satisfies Record<string, unknown>;
}

/**
 * Decides tracing on the server alone, never from the caller's trace headers,
 * which a client could set to have every request traced. It returns a
 * boolean because Sentry compares a rate against the client's `sample_rand`.
 */
export function serverTraceSampler(rate: number, random: () => number = Math.random) {
  return (): boolean => random() < rate;
}

/**
 * Where a tracker sends its trace headers (`sentry-trace`, `baggage`): to `origin`'s requests
 * alone, or nowhere when none is given or it is empty. Sentry sends them to every host when no target is set, and
 * matches a string target anywhere in a URL, so the origin is anchored: `https://api.test` does not
 * match `https://api.test.evil.io`.
 */
export function tracePropagationTargets(origin?: string): RegExp[] {
  if (!origin) return [];
  const escaped = new URL(origin).origin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return [new RegExp(`^${escaped}(?:[/?#]|$)`)];
}
