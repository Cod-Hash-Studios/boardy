import { describe, expect, it, spyOn } from "bun:test";
import { readFileSync } from "node:fs";
import { peerPerTest } from "@app/testing/peer";
import { UnansweredError } from "@app/utils/outbound";
import { runAsJob } from "../../../../src/common/job-context";
import {
  createResendBatchSender,
  createResendSender,
  EmailRefused,
  RECEIVES_NO_MAIL,
  receivesNoMail,
} from "../../../../src/integrations/resend/client";

/** A local stand-in for Resend, to test how the real SDK behaves when the provider is late or silent. */
const provider = peerPerTest();

const message = { to: "person@mail.stand-in", subject: "Code", html: "<p>123456</p>" };

describe("the Resend sender", () => {
  it("gives up on a provider that does not answer in time", async () => {
    // Answers long after the sender's timeout, but does answer, so a sender without a
    // timeout fails the test rather than hanging the suite.
    const late = () =>
      new Promise<Response>((resolve) =>
        setTimeout(() => resolve(Response.json({ id: "email_late" })), 3_000),
      );
    const send = createResendSender({
      apiKey: "re_test",
      from: "App <app@example.test>",
      timeoutMs: 100,
      baseUrl: await provider(late),
    });
    // The SDK and the sender both log the failure, which is not under test.
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    try {
      // The SDK answers a timeout like a refused connection, so the failure says which.
      const failure = await send(message).then(
        () => null,
        (error: unknown) => error as Error,
      );
      expect(failure?.message).toBe("Email delivery failed: the provider did not answer in time");
      expect(failure?.cause).toBeInstanceOf(UnansweredError);
      expect((failure?.cause as UnansweredError | undefined)?.reason).toBe("timeout");
    } finally {
      quiet.mockRestore();
    }
  });

  it("stops waiting on the provider when the job attempt it runs in is given up on", async () => {
    const late = async () =>
      new Promise<Response>((resolve) =>
        setTimeout(() => resolve(Response.json({ id: "email_late" })), 3_000),
      );
    const send = createResendSender({
      apiKey: "re_test",
      from: "App <app@example.test>",
      timeoutMs: 10_000,
      baseUrl: await provider(late),
    });
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    const attempt = new AbortController();
    try {
      const pending = runAsJob("probe", () => send(message), attempt.signal).then(
        () => null,
        (error: unknown) => error as Error,
      );
      attempt.abort();
      const failure = await pending;
      // The provider succeeds after 3 s, so only the attempt's abort makes this fail,
      // whatever the machine's load.
      expect(failure?.message).toMatch(/^Email delivery failed/);
    } finally {
      quiet.mockRestore();
    }
  });

  it("gives up on a provider whose refusal stalls after its headers", async () => {
    // The SDK reads a refusal's body to parse it, so the deadline must cover the body too.
    const stalled = async () =>
      new Response(new ReadableStream({ start() {} }), {
        status: 500,
        headers: { "content-type": "application/json" },
      });
    const send = createResendSender({
      apiKey: "re_test",
      from: "App <app@example.test>",
      timeoutMs: 100,
      baseUrl: await provider(stalled),
    });
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    try {
      const failure = await send(message).then(
        () => null,
        (error: unknown) => error as Error,
      );
      expect(failure?.message).toBe("Email delivery failed: the provider did not answer in time");
      expect(failure?.cause).toBeInstanceOf(UnansweredError);
    } finally {
      quiet.mockRestore();
    }
  });

  it("fails when the provider refuses the message, and logs neither its recipient nor its subject", async () => {
    // The rate limit, as the provider answers it.
    const send = createResendSender({
      apiKey: "re_test",
      from: "App <app@example.test>",
      timeoutMs: 2_000,
      baseUrl: await provider(async () =>
        Response.json(
          { statusCode: 429, name: "rate_limit_exceeded", message: "Too many requests" },
          { status: 429 },
        ),
      ),
    });
    const logged: string[] = [];
    const spy = spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    });
    try {
      await expect(
        send({ ...message, subject: "Claire Martin invited you to Northwind" }),
      ).rejects.toThrow("Email delivery failed");
    } finally {
      spy.mockRestore();
    }
    const failure = logged.find((line) => line.includes("email send failed"));
    expect(failure).toContain("mail.stand-in");
    expect(failure).not.toContain("person@");
    expect(failure).not.toContain("Claire");
  });

  it("posts the message as it was given, where a reply goes included", async () => {
    let posted: Record<string, unknown> = {};
    const send = createResendSender({
      apiKey: "re_test",
      from: "App <app@example.test>",
      timeoutMs: 2_000,
      baseUrl: await provider(async (request) => {
        posted = (await request.json()) as Record<string, unknown>;
        return Response.json({ id: "email_1" });
      }),
    });
    await send({ ...message, replyTo: "visitor@example.test" });
    expect(posted).toMatchObject({
      from: "App <app@example.test>",
      to: "person@mail.stand-in",
      subject: "Code",
      html: "<p>123456</p>",
      reply_to: "visitor@example.test",
    });
  });

  it("sends when the provider answers in time", async () => {
    // The control: a timeout that fired on every call would pass the test above.
    const send = createResendSender({
      apiKey: "re_test",
      from: "App <app@example.test>",
      timeoutMs: 2_000,
      baseUrl: await provider(async () => Response.json({ id: "email_1" })),
    });
    await expect(send(message)).resolves.toEqual({ id: "email_1" });
  });

  const refusal = async (status: number, name: string, headers: Record<string, string> = {}) => {
    const send = createResendSender({
      apiKey: "re_test",
      from: "App <app@example.test>",
      timeoutMs: 2_000,
      baseUrl: await provider(async () =>
        Response.json({ statusCode: status, name, message: name }, { status, headers }),
      ),
    });
    const quiet = spyOn(console, "error").mockImplementation(() => {});
    try {
      return await send(message).then(
        () => null,
        (error: unknown) => error as EmailRefused,
      );
    } finally {
      quiet.mockRestore();
    }
  };

  it("tells a refusal for now, its Retry-After read, from one for good", async () => {
    const limited = await refusal(429, "rate_limit_exceeded", { "retry-after": "3" });
    expect(limited).toBeInstanceOf(EmailRefused);
    expect(limited).toMatchObject({
      status: 429,
      code: "resend_rate_limit_exceeded",
      retryAfterMs: 3000,
      transient: true,
    });
    expect((await refusal(503, "application_error"))?.transient).toBe(true);
    expect(await refusal(422, "validation_error")).toMatchObject({
      status: 422,
      code: "resend_validation_error",
      transient: false,
    });
  });

  it("sends a message's headers and its Idempotency-Key", async () => {
    let posted: Record<string, unknown> = {};
    let key = null as string | null;
    const send = createResendSender({
      apiKey: "re_test",
      from: "App <app@example.test>",
      timeoutMs: 2_000,
      baseUrl: await provider(async (request) => {
        key = request.headers.get("idempotency-key");
        posted = (await request.json()) as Record<string, unknown>;
        return Response.json({ id: "email_1" });
      }),
    });
    const headers = { "List-Unsubscribe": "<https://app.example.test/u>" };
    await send({ ...message, headers }, { idempotencyKey: "delivery-1" });
    expect(key).toBe("delivery-1");
    expect(posted.headers).toEqual(headers);
  });

  it("posts a batch to Resend's batch endpoint and answers each message's id in order", async () => {
    let path = "";
    let count = 0;
    let key = null as string | null;
    const send = createResendBatchSender({
      apiKey: "re_test",
      from: "App <app@example.test>",
      timeoutMs: 2_000,
      baseUrl: await provider(async (request) => {
        path = new URL(request.url).pathname;
        key = request.headers.get("idempotency-key");
        count = ((await request.json()) as unknown[]).length;
        return Response.json({ data: [{ id: "b_1" }, { id: "b_2" }] });
      }),
    });
    const answer = await send([message, { ...message, to: "other@mail.stand-in" }], {
      idempotencyKey: "batch-1",
    });
    expect({ path, count, key }).toEqual({ path: "/emails/batch", count: 2, key: "batch-1" });
    expect(answer).toEqual({ ids: ["b_1", "b_2"] });
  });
});

/**
 * The domains RFC 2606 and RFC 6761 reserve receive no mail: a message to
 * one never reaches the vendor, which would accept it and bounce it.
 */
describe("the reserved domains", () => {
  const RESERVED = [
    "example.com",
    "example.net",
    "example.org",
    "example",
    "test",
    "invalid",
    "localhost",
    "shop.example",
    "app.test",
    "anonymous.placeholder.invalid",
    "dev.localhost",
    "a.b.example.com",
  ];

  /** A small PRNG under a fixed seed, so a failing spelling is the same on every run. */
  function seeded(seed: number) {
    let state = seed;
    return (n: number) => {
      state = (state * 1103515245 + 12345) % 2 ** 31;
      return state % n;
    };
  }

  /** One spelling of an address on `domain`: its case, trailing dots, a subdomain, a display name, spaces. */
  function spelling(domain: string, pick: (n: number) => number): string {
    const cased = [...domain].map((char) => (pick(2) === 0 ? char.toUpperCase() : char)).join("");
    const host = `${pick(3) === 0 ? "mx." : ""}${cased}${".".repeat(pick(3))}`;
    const address = `${["owner", "A.B+c", "x"][pick(3)]}@${host}`;
    const wrapped = [address, `Olivia Owner <${address}>`, `"a@gmail.com" <${address}>`][pick(3)];
    return `${" ".repeat(pick(2))}${wrapped}${" ".repeat(pick(2))}`;
  }

  /** A sender whose stand-in counts the requests that reach it. */
  async function counted() {
    let reached = 0;
    const baseUrl = await provider(async () => {
      reached++;
      return Response.json({ id: "email_1", data: [{ id: "b_1" }, { id: "b_2" }] });
    });
    const options = {
      apiKey: "re_test",
      from: "App <app@example.test>",
      timeoutMs: 2_000,
      baseUrl,
    };
    return {
      send: createResendSender(options),
      sendBatch: createResendBatchSender(options),
      reached: () => reached,
    };
  }

  const refusalOf = (sending: Promise<unknown>) =>
    sending.then(
      () => null,
      (error: unknown) => error as EmailRefused,
    );

  it("refuses every spelling of a reserved domain", () => {
    const pick = seeded(2606);
    for (let run = 0; run < 200; run++) {
      const domain = RESERVED[pick(RESERVED.length)] as string;
      const to = spelling(domain, pick);
      expect({ to, refused: receivesNoMail(to) }).toEqual({ to, refused: true });
    }
  });

  it("sends to a domain that only looks reserved", () => {
    for (const to of [
      "a@example.community",
      "a@example.com.fr",
      "a@notexample.com",
      "a@test.com",
      "a@mytest.fr",
      "a@invalid.io",
      "a@localhost.example.org.uk",
      "Example <a@gmail.com>",
      '"a@example.com" <real@gmail.com>',
    ])
      expect({ to, refused: receivesNoMail(to) }).toEqual({ to, refused: false });
  });

  it("refuses a reserved recipient before any request, logging its domain alone at info", async () => {
    const { send, reached } = await counted();
    const lines: string[] = [];
    const spy = spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(" "));
    });
    let failure: EmailRefused | null;
    try {
      failure = await refusalOf(send({ ...message, to: "owner@example.com" }));
    } finally {
      spy.mockRestore();
    }
    expect(reached()).toBe(0);
    expect(failure).toBeInstanceOf(EmailRefused);
    expect(failure).toMatchObject({ code: RECEIVES_NO_MAIL, status: null, transient: false });
    const skipped = lines.find((line) => line.includes("email skipped"));
    expect(skipped).toContain("INFO");
    expect(skipped).toContain("example.com");
    expect(skipped).not.toContain("owner@");
  });

  it("sends to an ordinary domain", async () => {
    const { send, reached } = await counted();
    await expect(send(message)).resolves.toMatchObject({ id: "email_1" });
    expect(reached()).toBe(1);
  });

  it("refuses a batch with one reserved recipient anywhere in it", async () => {
    const { sendBatch, reached } = await counted();
    const quiet = spyOn(console, "log").mockImplementation(() => {});
    try {
      const failure = await refusalOf(
        sendBatch([message, { ...message, to: "member@EXAMPLE.com." }]),
      );
      expect(failure?.code).toBe(RECEIVES_NO_MAIL);
    } finally {
      quiet.mockRestore();
    }
    expect(reached()).toBe(0);
    await expect(sendBatch([message, { ...message, to: "b@mail.stand-in" }])).resolves.toEqual({
      ids: ["b_1", "b_2"],
    });
    expect(reached()).toBe(1);
  });

  it("leaves an address without a domain to the vendor", () => {
    expect(receivesNoMail("nobody")).toBe(false);
  });

  /**
   * The SDK's calls a source makes outside a request handed to `within()`,
   * the step that checks the recipients: each would reach the vendor
   * unchecked.
   */
  function unchecked(source: string): number {
    const calls = [...source.matchAll(/\bclient\.\w+\.\w+\(/g)].length;
    const handed = [
      ...source.matchAll(
        /within\(options, [^\n]*\(signal\) => \{\n(?:[^\n]*\n){0,3}?[^\n]*\bclient\.\w+\.\w+\(/g,
      ),
    ].length;
    return calls - handed;
  }

  it("refuses a sender that skips the check", () => {
    const source = readFileSync(
      new URL("../../../../src/integrations/resend/client.ts", import.meta.url),
      "utf8",
    );
    expect(unchecked(source)).toBe(0);
    // A plant: a send written beside `within()` is counted.
    const planted = source.replace(
      "return { ids: answer.data.map",
      "await client.emails.send(payload[0] as never);\n    return { ids: answer.data.map",
    );
    expect(planted).not.toBe(source);
    expect(unchecked(planted)).toBe(1);
    // And the check runs before the request's deadline starts.
    expect(source.indexOf("if (skippedForNoMail(recipients))")).toBeGreaterThan(0);
    expect(source.indexOf("if (skippedForNoMail(recipients))")).toBeLessThan(
      source.indexOf("const bound = deadline("),
    );
  });
});
