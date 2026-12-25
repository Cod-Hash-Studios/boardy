import { describe, expect, it } from "bun:test";
import { peerPerTest } from "@app/testing/peer";
import { UnansweredError } from "@app/utils/outbound";
import { createGitHubSignIn } from "../../../../src/integrations/github";

/**
 * A local stand-in for GitHub's token endpoint and API, to test the sign-in when GitHub is late
 * or refuses. The whole flow is `tests/integration/modules/auth/github.test.ts`.
 */
const peer = peerPerTest();

const CLIENT = { clientId: "Iv1.client", clientSecret: "secret-1" };
const exchange = { code: "code-1", codeVerifier: "verifier-1", redirectURI: "https://app.test/cb" };
const late = () =>
  new Promise<Response>((resolve) => setTimeout(() => resolve(Response.json({})), 3_000));

async function failureOf(work: Promise<unknown>): Promise<unknown> {
  return work.then(
    () => null,
    (error: unknown) => error,
  );
}

describe("the GitHub code exchange", () => {
  it("gives up on a token endpoint that does not answer in time", async () => {
    const tokenUrl = await peer(late);
    const failure = await failureOf(
      createGitHubSignIn({ ...CLIENT, tokenUrl, timeoutMs: 100 }).exchangeCode(exchange),
    );
    expect(failure).toBeInstanceOf(UnansweredError);
    expect((failure as UnansweredError).reason).toBe("timeout");
  });

  it("sends the code, its verifier and the app's credentials, and answers the access token", async () => {
    let sent: URLSearchParams | null = null;
    const tokenUrl = await peer(async (request) => {
      sent = new URLSearchParams(await request.text());
      return Response.json({ access_token: "gho_1", token_type: "bearer", scope: "user:email" });
    });
    const answer = await createGitHubSignIn({ ...CLIENT, tokenUrl }).exchangeCode(exchange);
    expect(answer.access_token).toBe("gho_1");
    expect(Object.fromEntries(sent ?? [])).toEqual({
      code: "code-1",
      code_verifier: "verifier-1",
      redirect_uri: "https://app.test/cb",
      client_id: CLIENT.clientId,
      client_secret: CLIENT.clientSecret,
    });
  });

  it("fails on a refusal GitHub answers 200, and follows no redirect", async () => {
    const refused = await peer(() => Response.json({ error: "bad_verification_code" }));
    await expect(
      createGitHubSignIn({ ...CLIENT, tokenUrl: refused }).exchangeCode(exchange),
    ).rejects.toThrow("GitHub's token endpoint gave no access token");
    const redirected = await peer(
      () => new Response(null, { status: 307, headers: { location: "/elsewhere" } }),
    );
    await expect(
      createGitHubSignIn({ ...CLIENT, tokenUrl: redirected }).exchangeCode(exchange),
    ).rejects.toThrow("GitHub's token endpoint answered 307");
  });
});

describe("the account's identity", () => {
  it("gives up on an API that does not answer in time", async () => {
    const apiUrl = await peer(late);
    const failure = await failureOf(
      createGitHubSignIn({ ...CLIENT, apiUrl, timeoutMs: 100 }).identityOf("gho_1"),
    );
    expect(failure).toBeInstanceOf(UnansweredError);
  });

  it("is refused without a primary address GitHub verified", async () => {
    const identity = (emails: unknown) =>
      peer((request) =>
        new URL(request.url).pathname === "/user"
          ? Response.json({ id: 1, login: "claire" })
          : Response.json(emails),
      ).then((apiUrl) => createGitHubSignIn({ ...CLIENT, apiUrl }).identityOf("gho_1"));
    expect(await identity([{ email: "a@b.example", primary: true, verified: true }])).toEqual({
      sub: "1",
      email: "a@b.example",
      name: "claire",
    });
    expect(await identity([{ email: "a@b.example", primary: true, verified: false }])).toBeNull();
    expect(await identity([{ email: "a@b.example", primary: false, verified: true }])).toBeNull();
    expect(await identity([])).toBeNull();
  });
});
