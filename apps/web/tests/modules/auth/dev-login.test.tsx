import { describe, expect, it } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PublicConfigDTO } from "@app/types/modules/auth/dto";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DevLoginLink } from "@/modules/auth/components/dev-login-link";
import { DevSignIn } from "@/modules/auth/components/dev-sign-in";
import { DEMO_PEOPLE } from "@/modules/auth/demo-people";
import { devSignInOffer } from "@/modules/auth/dev-sign-in";
import { answerFetch } from "../../helpers/fetch";
import { type SentRequest, sentRequest } from "../../helpers/fixtures";
import { messageOf, renderWithProviders } from "../../helpers/render";

/**
 * The dev sign-in page answers 404 unless the API publishes its test code, which it refuses in
 * production. A click signs a demo person in through the email-code flow.
 */

const t = messageOf();

/** The requests the config's read sent, so a `null` offer is proven the API's answer. */
let configReads = 0;

/** The public config as the API answers it, with `testCode`. */
function config(testCode: string | null): PublicConfigDTO {
  return {
    auth: {
      google: false,
      googleIdToken: false,
      apple: false,
      appleWeb: false,
      github: false,
      anonymous: false,
      testCode,
    },
    mobile: {
      ios: { minimumVersion: null, storeUrl: null },
      android: { minimumVersion: null, storeUrl: null },
    },
    push: { web: null },
    storage: { readOrigin: null },
    hostedAgent: false,
    screens: { origin: "http://screens.test" },
  };
}

const answerConfig = (answer: () => Response) =>
  answerFetch(async (input) => {
    if (!String(input instanceof Request ? input.url : input).endsWith("/api/v1/config"))
      throw new Error(`unexpected request ${String(input)}`);
    configReads++;
    return answer();
  });

describe("the dev sign-in page's offer", () => {
  it("is none, the page's 404, while the API publishes no test code, as in production", async () => {
    configReads = 0;
    answerConfig(() => Response.json({ data: config(null) }));
    expect(await devSignInOffer()).toBeNull();
    expect(configReads).toBe(1);
  });

  it("is none when the API does not answer", async () => {
    configReads = 0;
    answerConfig(() => Response.json({ code: "INTERNAL_ERROR" }, { status: 503 }));
    expect(await devSignInOffer()).toBeNull();
    expect(configReads).toBe(1);
  });

  it("is the demo world's people and the code once the API publishes one", async () => {
    answerConfig(() => Response.json({ data: config("123456") }));
    expect(await devSignInOffer()).toEqual({ code: "123456", people: DEMO_PEOPLE });
  });
});

describe("the dev sign-in page on a served build", () => {
  /**
   * Origin: the preview serves a copy of the build from a temporary folder,
   * with no docs/ above it, and the page answered 500 reading the demo world
   * there. The people come from the build.
   */
  it("offers the demo people from a working directory with no docs/ above it", async () => {
    const before = process.cwd();
    process.chdir(mkdtempSync(join(tmpdir(), "served-build-")));
    try {
      answerConfig(() => Response.json({ data: config("123456") }));
      expect((await devSignInOffer())?.people.owner.email).toBe("owner@example.com");
    } finally {
      process.chdir(before);
    }
  });
});

describe("the sign-in page's link to it", () => {
  it("shows only with a test code", () => {
    const { unmount } = renderWithProviders(<DevLoginLink config={config(null)} />);
    expect(screen.queryByRole("link", { name: t("auth.devLogin.link") })).toBeNull();
    unmount();
    renderWithProviders(<DevLoginLink config={null} />);
    expect(screen.queryByRole("link", { name: t("auth.devLogin.link") })).toBeNull();
  });

  it("leads to the dev sign-in when the API publishes a code", () => {
    renderWithProviders(<DevLoginLink config={config("123456")} />);
    const link = screen.getByRole("link", { name: t("auth.devLogin.link") });
    expect(link.getAttribute("href")).toBe("/dev-login");
  });
});

describe("a click on a demo person", () => {
  const people = DEMO_PEOPLE;

  /** Answers the code's sending and the sign-in, the sign-in with `signIn`; lists the requests. */
  function answerFlow(signIn: () => Response): SentRequest[] {
    const sent: SentRequest[] = [];
    answerFetch(async (input, init) => {
      const request = sentRequest(input, init);
      sent.push(request);
      return request.url.pathname.endsWith("/sign-in/email-otp")
        ? signIn()
        : Response.json({ success: true });
    });
    return sent;
  }

  it("sends the code to their address, signs in with the test code and lands on the dashboard", async () => {
    const sent = answerFlow(() => Response.json({ token: "t", user: { id: "u" } }));
    const { router } = renderWithProviders(<DevSignIn people={people} code="123456" />);
    await userEvent.click(
      screen.getByRole("button", {
        name: t("auth.devLogin.signInAs", { name: people.owner.name }),
      }),
    );
    await waitFor(() => expect(router).toEqual([{ method: "push", href: "/dashboard" }]));
    expect(sent.map((request) => [request.url.pathname, request.body])).toEqual([
      ["/api/auth/email-otp/send-verification-otp", { email: people.owner.email, type: "sign-in" }],
      ["/api/auth/sign-in/email-otp", { email: people.owner.email, otp: "123456" }],
    ]);
  });

  it("lists every person with their role and address", () => {
    renderWithProviders(<DevSignIn people={people} code="123456" />);
    for (const role of ["owner", "admin", "member", "platformAdmin"] as const) {
      expect(screen.getByText(people[role].email)).not.toBeNull();
      expect(
        screen.getByRole("button", {
          name: t("auth.devLogin.signInAs", { name: people[role].name }),
        }),
      ).not.toBeNull();
    }
  });

  it("signs in once at a time", async () => {
    let release = () => {};
    const sent = answerFlow(() => Response.json({ token: "t", user: { id: "u" } }));
    answerFetch(async (input, init) => {
      const request = sentRequest(input, init);
      sent.push(request);
      if (request.url.pathname.endsWith("/send-verification-otp"))
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      return Response.json({ success: true, token: "t", user: { id: "u" } });
    });
    renderWithProviders(<DevSignIn people={people} code="123456" />);
    const owner = screen.getByRole("button", {
      name: t("auth.devLogin.signInAs", { name: people.owner.name }),
    });
    const admin = screen.getByRole("button", {
      name: t("auth.devLogin.signInAs", { name: people.admin.name }),
    });
    await userEvent.click(owner);
    await userEvent.click(admin);
    release();
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(
      sent.every((request) => (request.body as { email?: string }).email === people.owner.email),
    ).toBe(true);
  });

  it("says why a sign-in failed, the button free again", async () => {
    answerFlow(() =>
      Response.json({ code: "TOO_MANY_REQUESTS", message: "Too many requests" }, { status: 429 }),
    );
    renderWithProviders(<DevSignIn people={people} code="123456" />);
    const owner = screen.getByRole("button", {
      name: t("auth.devLogin.signInAs", { name: people.owner.name }),
    });
    await userEvent.click(owner);
    expect(await screen.findByText(t("auth.errors.rateLimited"))).not.toBeNull();
    expect(owner.getAttribute("aria-disabled")).not.toBe("true");
  });
});
