import { describe, expect, it } from "bun:test";
import fc from "fast-check";
import { describeError } from "../src/describe-error";
import {
  isSecretKey,
  MASKED_EMAIL,
  REDACTED,
  redactFields,
  redactText,
  redactVendorEvent,
  redactVendorText,
  serverTraceSampler,
  tracePropagationTargets,
} from "../src/redact";

describe("isSecretKey", () => {
  it("names a credential or an address in any case and with any separator", () => {
    for (const key of [
      "authorization",
      "Authorization",
      "cookie",
      "set-cookie",
      "Set-Cookie",
      "password",
      "newPassword",
      "clientSecret",
      "BETTER_AUTH_SECRET",
      "token",
      "accessToken",
      "refresh_token",
      "apiKey",
      "x-api-key",
      "credentials",
      "otp",
      "OTP",
      "email",
      "userEmail",
      "e-mail",
      "privateKey",
      "PRIVATE_KEY",
      "dsn",
      "SENTRY_DSN",
      "signature",
      "stripe-signature",
    ]) {
      expect(isSecretKey(key)).toBe(true);
    }
  });

  it("keeps the fields a record is searched by", () => {
    for (const key of [
      "code",
      "causeCode",
      "requestId",
      "userId",
      "actorId",
      "fingerprint",
      "footprint",
      "status",
      "path",
      "durationMs",
      "job",
      "jobId",
    ]) {
      expect(isSecretKey(key)).toBe(false);
    }
  });
});

describe("redactText, on an address", () => {
  it("masks every address in a sentence and leaves the rest", () => {
    expect(redactText("invite sent to anna.dupont+test@example.co.uk by ops@corp.io")).toBe(
      `invite sent to ${MASKED_EMAIL} by ${MASKED_EMAIL}`,
    );
  });

  it("leaves text without an address untouched", () => {
    expect(redactText("Failed query: select 1 @ 10:00")).toBe("Failed query: select 1 @ 10:00");
  });

  it("leaves no generated address in any surrounding text", () => {
    fc.assert(
      fc.property(fc.string(), fc.emailAddress(), fc.string(), (before, email, after) => {
        const masked = redactText(`${before} ${email} ${after}`);
        expect(masked).not.toContain(email);
      }),
      { seed: 20261127, numRuns: 2000 },
    );
  });
});

describe("redactFields", () => {
  it("replaces a secret field whole, at any depth, and keeps a named field as written", () => {
    const input = {
      requestId: "req-1",
      headers: { authorization: "Bearer abc", cookie: "s=1", accept: "json" },
      nested: [{ token: "t" }, { label: "Olive" }],
      userEmail: "olive@example.test",
      code: "ECONNREFUSED",
      path: "/api/v1/items/9b2c",
    };
    expect(redactFields(input)).toEqual({
      requestId: "req-1",
      headers: { authorization: REDACTED, cookie: REDACTED, accept: "json" },
      nested: [{ token: REDACTED }, { label: "Olive" }],
      userEmail: REDACTED,
      code: "ECONNREFUSED",
      path: "/api/v1/items/9b2c",
    });
  });

  it("writes an object two fields share in both", () => {
    const shared = { id: "o-1" };
    expect(redactFields({ from: shared, to: shared })).toEqual({ from: shared, to: shared });
  });

  it("does not change what it was given", () => {
    const input = { password: "hunter2" };
    redactFields(input);
    expect(input.password).toBe("hunter2");
  });

  it("writes an error as its scrubbed message, and survives a cycle", () => {
    const cyclic: Record<string, unknown> = { name: "loop" };
    cyclic.self = cyclic;
    expect(
      redactFields({ error: new Error("no account for a@b.co"), cyclic, n: 3, ok: true }),
    ).toEqual({
      error: `no account for ${MASKED_EMAIL}`,
      cyclic: { name: "loop", self: REDACTED },
      n: 3,
      ok: true,
    });
  });
});

describe("redactText, on a URL's query and a credential", () => {
  // Percent-encoded bytes, `+` for a space, and `/`, as a query writes them.
  const value = fc.stringMatching(/^[A-Za-z0-9_~.%+/-]{10,28}$/).map((rest) => `Qx${rest}`);
  const parameterName = fc.oneof(
    fc.constantFrom(
      "token",
      "code",
      "state",
      "X-Amz-Signature",
      "X-Amz-Credential",
      "id_token",
      "list",
      "next",
      "redirect_uri",
    ),
    // Names with non-word characters, such as OData's `$filter` or `&amp;`.
    fc.constantFrom("$filter", "amp;code", "ids[]", "a:b", "x!"),
    fc.stringMatching(/^[a-z$;:!*()'][a-z_$;:!*()']{0,11}$/),
  );
  const path = fc
    .array(fc.stringMatching(/^[a-z0-9-]{1,10}$/), { minLength: 0, maxLength: 4 })
    .map((segments) => `/${segments.join("/")}`);
  const host = fc.constantFrom(
    "http://localhost:3001",
    "https://app.example.test",
    "https://bucket.s3.eu-west-1.example.test",
    "",
  );
  const url = fc
    .tuple(
      host,
      path,
      fc.array(fc.tuple(parameterName, value), { minLength: 1, maxLength: 5 }),
      // An OAuth implicit grant's `#code=…&state=…`.
      fc.oneof(
        fc.constant([] as [string, string][]),
        fc.array(fc.tuple(parameterName, value), { minLength: 1, maxLength: 3 }),
      ),
    )
    .map(([origin, at, query, fragment]) => {
      const pairs = (list: [string, string][]) =>
        list.map(([key, secret]) => `${key}=${secret}`).join("&");
      return {
        values: [...query, ...fragment].map(([, secret]) => secret),
        text: `${origin}${at}?${pairs(query)}${fragment.length > 0 ? `#${pairs(fragment)}` : ""}`,
      };
    });
  const userinfo = fc
    .tuple(
      fc.constantFrom("postgres", "redis", "amqp", "https"),
      fc.constantFrom("", "app", "default"),
      value.map((secret) => secret.replace(/[/%]/g, "_")),
      fc.constantFrom("localhost:5432", "db", "127.0.0.1:6379", "[::1]:5432", "db.internal"),
    )
    .map(([scheme, user, secret, at]) => ({
      values: [secret],
      text: `${scheme}://${user}:${secret}@${at}/app`,
    }));
  const credential = value.chain((secret) =>
    fc.constantFrom(
      { values: [secret], text: `Bearer ${secret}` },
      { values: [secret], text: `authorization: Bearer ${secret}` },
      { values: [secret], text: `Basic ${secret}` },
      { values: [secret], text: `invalid token: ${secret}` },
      { values: [secret], text: `cookie: app.session_token=${secret}` },
    ),
  );
  const cookies = fc
    .tuple(value, value)
    .chain(([first, second]) =>
      fc.constantFrom(
        { values: [first, second], text: `Cookie: theme=${first}; sid=${second}` },
        { values: [first, second], text: `"cookie":"a=${first}; b=${second}"` },
        { values: [first, second], text: `set-cookie: sid=${first}; Path=/; x=${second}` },
      ),
    );
  const jwt = value
    .map((secret) => secret.replace(/[.~%+/]/g, "_"))
    .map((secret) => ({
      values: [secret],
      text: `eyJhbGciOiJIUzI1NiJ9.${secret}.${secret.slice(2)}`,
    }));
  const leak = fc.oneof(url, credential, cookies, userinfo, jwt);
  const carriers: Record<string, (text: string) => unknown> = {
    message: (text) => describeError(new Error(`upstream refused GET ${text} (502)`)),
    cause: (text) =>
      describeError(new Error("fetch failed", { cause: new Error(`refused ${text}`) })),
    thrown: (text) => describeError(`refused ${text}`),
    field: (text) => redactFields({ error: new Error(`fetch failed: ${text}`) }),
    nested: (text) => redactFields({ context: { errors: [new Error(text)] } }),
  };

  it("leaves no query value nor credential, whichever way the error is written", () => {
    fc.assert(
      fc.property(leak, fc.constantFrom(...Object.keys(carriers)), ({ values, text }, carrier) => {
        const written = JSON.stringify(carriers[carrier]?.(text));
        for (const secret of values) expect(written).not.toContain(secret);
      }),
      { seed: 20261123, numRuns: 3000 },
    );
  });

  // The surrounding text is generated, so the scrubber must find a secret by its own shape.
  it("leaves no secret whatever text surrounds it", () => {
    const around = fc.string({ maxLength: 40 });
    const gap = fc.constantFrom(" ", "\n", "\t", " (", ") ", ", ", "; ");
    fc.assert(
      fc.property(
        around,
        gap,
        leak,
        gap,
        around,
        (before, open, { values, text }, close, after) => {
          const written = redactText(`${before}${open}${text}${close}${after}`);
          for (const secret of values) expect(written).not.toContain(secret);
        },
      ),
      { seed: 20261127, numRuns: 5000 },
    );
  });

  it("replaces a URL's password, every cookie pair and a fragment's values", () => {
    const written = [
      "postgres://app:s3cretPw@localhost:5432/app",
      "redis://:r3disPw@127.0.0.1:6379",
      "Cookie: theme=dark; sid=SESSIONSID",
      "https://app.example.test/fr/callback#code=OAUTHCODE&state=s",
      "/api/v1/people?$filter=PERSONNAME",
    ]
      .map(redactText)
      .join("\n");
    for (const secret of ["s3cretPw", "r3disPw", "SESSIONSID", "OAUTHCODE", "PERSONNAME"])
      expect(written).not.toContain(secret);
    expect(written).toContain("localhost:5432/app");
  });

  it("keeps the path, the parameters' names, and a stack frame's line", () => {
    expect(redactText("http://localhost:3001/api/v1/unsubscribe?token=abc&list=news")).toBe(
      `http://localhost:3001/api/v1/unsubscribe?token=${REDACTED}&list=${REDACTED}`,
    );
    const stack = "Error: x\n    at verify (/app/src/common/signatures.ts:40:3)";
    expect(redactText(stack)).toBe(stack);
  });

  it("is the core of the vendor's scrubber", () => {
    fc.assert(
      fc.property(leak, ({ values, text }) => {
        const written = redactVendorText(`refused ${text}`);
        for (const secret of values) expect(written).not.toContain(secret);
      }),
      { seed: 20261127, numRuns: 2000 },
    );
  });
});

describe("redactVendorEvent", () => {
  const word = (min: number, max: number) =>
    fc.stringMatching(new RegExp(`^[A-Za-z0-9]{${min},${max}}$`));
  const secret = word(12, 32).map((rest) => `Qx${rest}`);
  const name = fc
    .tuple(fc.stringMatching(/^[A-Z][a-z]{3,9}$/), fc.stringMatching(/^[A-Z][a-z]{3,9}$/))
    .map(([first, last]) => [`Zq${first}`, `Zq${last}`] as const);

  type Leak = { values: readonly string[]; text: string };

  const emailLeak: fc.Arbitrary<Leak> = fc
    .tuple(
      secret,
      fc.constantFrom(
        "example.test",
        "mail.example.org",
        "EXAMPLE.TEST",
        "exämple.ch",
        "münchen.de",
        "例え.jp",
      ),
    )
    .chain(([local, domain]) =>
      fc.constantFrom<Leak>(
        { values: [local], text: `${local}@${domain}` },
        { values: [local], text: `${local.toUpperCase()}@${domain}` },
        { values: [local], text: `${local}+tag@${domain}` },
        { values: [local], text: `${local}%40${domain}` },
        { values: [local], text: `<${local}@${domain}>` },
        { values: [local], text: `/admin/users/${local}@${domain}/sessions` },
      ),
    );
  const tokenLeak: fc.Arbitrary<Leak> = secret.chain((token) =>
    fc.constantFrom<Leak>(
      { values: [token], text: `Bearer ${token}` },
      { values: [token], text: `bearer ${token}` },
      { values: [token], text: `Authorization: Basic ${token}` },
      { values: [token], text: `token=${token}` },
      { values: [token], text: `access_token: ${token}` },
      { values: [token], text: `"apiKey":"${token}"` },
      { values: [token], text: `refresh-token = '${token}'` },
      { values: [token], text: `/reset?token=${token}` },
      { values: [token], text: `https://app.example/fr/callback#access_token=${token}` },
      { values: [token], text: `eyJhbGciOiJIUzI1NiJ9.${token}.${token.slice(2)}` },
    ),
  );
  const cookieLeak: fc.Arbitrary<Leak> = secret.chain((value) =>
    fc.constantFrom<Leak>(
      { values: [value], text: `cookie: app.session_token=${value}` },
      { values: [value], text: `Cookie: theme=dark; __Secure-app.session_token=${value}` },
      { values: [value], text: `set-cookie: app.session_token=${value}; Path=/; HttpOnly` },
    ),
  );
  const queryLeak: fc.Arbitrary<Leak> = name.chain(([first, last]) =>
    fc.constantFrom<Leak>(
      { values: [first, last], text: `/admin/users?search=${first}%20${last}` },
      { values: [first, last], text: `/admin/users?search=${first}+${last}` },
      { values: [first, last], text: `/fr/admin/users?cursor=a1&search=${first}%20${last}` },
      {
        values: [first, last],
        text: `https://app.example/en/admin/users?search=${first}%20${last}&limit=20`,
      },
      { values: [first, last], text: `GET /api/v1/admin/users?search=${first}+${last} failed` },
      { values: [first, last], text: `/fr/connexion?next=%2Fadmin%2Fusers%3Fsearch%3D${first}` },
      { values: [first, last], text: `search failed for ?search=${first}%20${last}` },
      { values: [first, last], text: `?search=${first}+${last}` },
      { values: [first, last], text: `(?q=${first}%20${last})` },
      { values: [first, last], text: `/api/v1/admin/users ?search=${first}+${last}` },
      { values: [first, last], text: `search=${first}%20${last}&limit=20` },
      { values: [first, last], text: `cursor=a1&query=${first}+${last}` },
    ),
  );
  const cookiePairsLeak: fc.Arbitrary<Leak> = fc
    .tuple(secret, secret)
    .chain(([first, second]) =>
      fc.constantFrom<Leak>(
        { values: [first, second], text: `Cookie: theme=${first}; sid=${second}` },
        { values: [first, second], text: `"cookie":"a=${first}; b=${second}"` },
        { values: [first, second], text: `set-cookie: sid=${first}; Path=/; x=${second}` },
      ),
    );
  const userinfoLeak: fc.Arbitrary<Leak> = fc
    .tuple(
      fc.constantFrom("postgres", "redis", "amqp", "https"),
      fc.constantFrom("", "app", "default"),
      secret,
      fc.constantFrom("localhost:5432", "db", "127.0.0.1:6379", "[::1]:5432", "db.internal"),
    )
    .map(([scheme, user, password, at]) => ({
      values: [password],
      text: `${scheme}://${user}:${password}@${at}/app`,
    }));
  const leak = fc.oneof(emailLeak, tokenLeak, cookieLeak, cookiePairsLeak, userinfoLeak, queryLeak);

  const carriers: Record<string, (text: string) => Record<string, unknown>> = {
    message: (text) => ({ message: text }),
    logentry: (text) => ({ logentry: { message: "%s failed", params: [text] } }),
    exception: (text) => ({
      exception: { values: [{ type: "Error", value: `the request failed: ${text}` }] },
    }),
    breadcrumbUrl: (text) => ({
      breadcrumbs: [{ category: "fetch", data: { method: "GET", url: text, status_code: 500 } }],
    }),
    breadcrumbMessage: (text) => ({ breadcrumbs: [{ category: "console", message: text }] }),
    requestUrl: (text) => ({
      request: {
        method: "GET",
        url: `https://app.example${text.startsWith("/") ? "" : "/"}${text}`,
      },
    }),
    requestQuery: (text) => ({ request: { method: "GET", query_string: text } }),
    requestHeader: (text) => ({
      request: { headers: { referer: text, cookie: text, authorization: text, "x-note": text } },
    }),
    requestCookies: (text) => ({ request: { cookies: { "app.session_token": text } } }),
    requestData: (text) => ({ request: { data: { comment: text } } }),
    extra: (text) => ({ extra: { detail: text }, contexts: { report: { where: text } } }),
    user: (text) => ({ user: { id: "u-1", email: text, username: text, ip_address: text } }),
  };

  it("leaves no address, token, cookie or query a person typed, in any field", () => {
    fc.assert(
      fc.property(leak, fc.constantFrom(...Object.keys(carriers)), ({ values, text }, carrier) => {
        const event = carriers[carrier]?.(text) ?? {};
        const sent = JSON.stringify(redactVendorEvent(event));
        for (const value of values) expect(sent).not.toContain(value);
      }),
      { seed: 20261120, numRuns: 3000 },
    );
  });

  it("drops a request's and a person's parts whole, whatever they hold, the person's id kept", () => {
    // No text pattern catches typed words, so only dropping the part removes them.
    const typed = "my diagnosis is Zqvertigo";
    const sent: object = redactVendorEvent({
      request: {
        method: "POST",
        url: "https://app.example/notes",
        data: { comment: typed },
        cookies: { theme: typed },
        headers: { "x-note": typed },
        query_string: `note=${typed}`,
        env: { REMOTE_ADDR: typed },
      },
      user: { id: "u-1", email: typed, username: typed, name: typed, ip_address: typed },
    });
    expect(JSON.stringify(sent)).not.toContain("Zqvertigo");
    expect(sent).toEqual({
      request: { method: "POST", url: "https://app.example/notes" },
      user: { id: "u-1" },
    });
  });

  it("cuts a query standing apart, a bare search, an address of a non-ASCII domain", () => {
    const sent = JSON.stringify(
      redactVendorEvent({
        breadcrumbs: [
          { category: "console", message: "search failed for ?search=ZqJean" },
          { data: { url: "/api/v1/admin/users ?search=ZqJean" } },
        ],
        tags: { q: "?search=ZqJean" },
        extra: { search: "search=ZqJean&limit=20" },
        message: "no account for qxlocal@exämple.ch",
      }),
    );
    expect(sent).not.toContain("ZqJean");
    expect(sent).not.toContain("qxlocal");
    // A parameter's name in prose is no query, so a failed statement stays readable.
    expect(redactVendorEvent({ message: "Failed query: select * from session" })).toEqual({
      message: "Failed query: select * from session",
    });
  });

  it("replaces a URL's password and every cookie pair, as a log does", () => {
    expect(
      redactVendorEvent({
        message: "connect failed: redis://default:hunter2@localhost:6379",
        extra: { header: "cookie: theme=dark; sid=abc123; app.session_token=X" },
      }),
    ).toEqual({
      message: `connect failed: redis://default:${REDACTED}@localhost:6379`,
      extra: { header: `cookie: ${REDACTED}` },
    });
  });

  it("keeps what a fault is read by: its type, its route, its status, its stack", () => {
    const event = {
      level: "error",
      tags: { job: "archive-requested", route: "/api/v1/orders/:id" },
      exception: {
        values: [
          {
            type: "TypeError",
            value: "Cannot read properties of undefined (reading 'title')",
            stacktrace: {
              frames: [{ filename: "/app/src/modules/orders/service.ts", lineno: 42 }],
            },
          },
        ],
      },
      request: { method: "PATCH", url: "https://app.example/api/v1/orders/9b2c" },
      breadcrumbs: [
        { category: "fetch", data: { url: "http://api:3001/api/v1/me", status_code: 200 } },
      ],
    };
    expect(redactVendorEvent(event)).toEqual(event);
  });

  it("does not change what it was given", () => {
    const event = { request: { url: "/admin/users?search=Jean", cookies: { a: "b" } } };
    redactVendorEvent(event);
    expect(event.request).toEqual({ url: "/admin/users?search=Jean", cookies: { a: "b" } });
  });
});

describe("serverTraceSampler", () => {
  it("answers a decision of its own draw at its rate, whatever the sampling context holds", () => {
    const draws = [0.04, 0.06];
    const sample = serverTraceSampler(0.05, () => draws.shift() ?? 1);
    expect(sample()).toBe(true);
    expect(sample()).toBe(false);
  });
});

describe("tracePropagationTargets", () => {
  it("matches the origin's own requests alone, its dots and port read as written", () => {
    const [target, ...rest] = tracePropagationTargets("https://api.test:8443/ignored/path");
    expect(rest).toEqual([]);
    for (const url of [
      "https://api.test:8443",
      "https://api.test:8443/v1?x=1",
      "https://api.test:8443#a",
    ])
      expect({ url, matched: target?.test(url) }).toEqual({ url, matched: true });
    for (const url of [
      "https://api.test:84430/v1",
      "https://api.test:8443.evil.io/v1",
      "https://apixtest:8443/v1",
      "https://evil.io/?u=https://api.test:8443/",
    ])
      expect({ url, matched: target?.test(url) }).toEqual({ url, matched: false });
  });

  it("matches nothing without an origin", () => {
    expect(tracePropagationTargets()).toEqual([]);
    expect(tracePropagationTargets("")).toEqual([]);
  });
});

describe("redactText, on an agent link's secret", () => {
  const SECRET = `cb_${"Zx9_-".repeat(8)}abc`;

  it("replaces it pasted in a message, a body's field and a URL", () => {
    for (const text of [
      `the agent sent ${SECRET} by mistake`,
      `{"note":"${SECRET}"}`,
      `https://example.com/a/${SECRET}/b`,
    ]) {
      const redacted = redactText(text);
      expect(redacted).not.toContain(SECRET.slice(3));
      expect(redacted).toContain(REDACTED);
    }
  });
});

describe("redactText, on a link's secret in a path", () => {
  const base64url = (bytes: number) =>
    fc
      .uint8Array({ minLength: bytes, maxLength: bytes })
      .map((random) => Buffer.from(random).toString("base64url"));
  // As the API mints them: a board's public link, a client's link, a signed address of the screens' origin.
  const signed = fc
    .tuple(fc.constantFrom("b", "c"), fc.uuid(), fc.uuid(), fc.uuid(), base64url(32))
    .map(
      ([kind, first, second, third, signature]) =>
        `${Buffer.from(`${kind}.${first}.${second}.${third}.1800000000`).toString("base64url")}.${signature}`,
    );
  // One that holds `cb_` by chance is cut there by an agent token's pattern: its start opens nothing.
  const link = fc
    .oneof(base64url(24), base64url(32), signed)
    .filter((token) => !token.includes("cb_"));
  const written = fc.constantFrom<(token: string) => string>(
    (token) => `https://board.example/fr/partage/${token}`,
    (token) => `/shared/${token}/play?page=2`,
    (token) => `https://board.example/fr/p/${token}?screen=1`,
    (token) => `the page /fr/avis/${token}.`,
    (token) => `(https://board.example/opinion/${token})`,
    (token) => `"url":"https:\\/\\/board.example\\/avis\\/${token}"`,
    (token) => `back to %2Favis%2F${token}`,
    (token) => `back to %2favis%2f${token}`,
    (token) => `https://screens.example/c/${token}/assets/logo.png`,
  );

  it("leaves none, whatever the page, in a log's error nor in the vendor's event", () => {
    fc.assert(
      fc.property(link, written, (token, write) => {
        const text = write(token);
        const event = {
          transaction: text,
          request: { method: "GET", url: text },
          breadcrumbs: [{ category: "navigation", data: { from: "/", to: text } }],
          exception: { values: [{ type: "Error", value: text }] },
        };
        const out = JSON.stringify([describeError(new Error(text)), redactVendorEvent(event)]);
        for (const part of token.split(".")) expect(out).not.toContain(part);
      }),
      { seed: 20261223, numRuns: 3000 },
    );
  });

  it("leaves no invitation's id, which its link alone holds", () => {
    const id = "3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b";
    for (const text of [
      `https://board.example/fr/invitations/${id}`,
      `back to %2Finvitations%2F${id}`,
      `GET /api/v1/lapsed-invitations/${id} failed`,
    ]) {
      expect(redactText(text)).toBe(text.replace(id, REDACTED));
      expect(redactVendorText(text)).toBe(text.replace(id, REDACTED));
    }
  });

  it("hides from the vendor the value of a secret whose name is as long as a link's", () => {
    expect(
      redactVendorText("/run/secrets/NOTIFICATIONS_UNSUBSCRIBE_SECRET: hunter2"),
    ).not.toContain("hunter2");
  });

  it("keeps the page's route, and what a fault is searched by", () => {
    const token = "Zx9_-".repeat(8);
    expect(redactText(`GET /fr/partage/${token}/jouer failed`)).toBe(
      `GET /fr/partage/${REDACTED}/jouer failed`,
    );
    for (const kept of [
      "/api/v1/boards/0f8fad5b-d9cb-469f-a165-70867728950e/screens",
      `/files/${"9f86d081".repeat(8)}`,
      "/blog/what-a-client-says-of-the-pages-we-made",
      "/_next/static/2D6X1OXn77DJxVnfYBJcp/_buildManifest.js",
      "https://board.example/_next/static/chunks/TheNameOfAComponentThatIsVeryLong.js:1:204",
    ])
      expect(redactText(kept)).toBe(kept);
  });

  it("masks an address whole, its name as long as a link's secret", () => {
    const name = "Anna-Dupont-of-the-Northern-Roastery";
    expect(redactText(`/admin/users/${name}@example.test`)).toBe(MASKED_EMAIL);
  });
});
