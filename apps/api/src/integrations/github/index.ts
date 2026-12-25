import { isObject } from "../../common/is-object";
import { fetchWithin } from "../../common/outbound";

/**
 * The server's side of GitHub sign-in on the web (decision 0021): the code exchange and the
 * account's identity, each request within a deadline. Better Auth handles the browser's side.
 *
 * GitHub is OAuth 2.0 without OpenID Connect: no ID token, so the identity is read from its API
 * with the access token, and the address is the account's primary one, only once GitHub verified it.
 */

export const GITHUB_AUTHORIZATION_URL = "https://github.com/login/oauth/authorize";
const GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token";
const GITHUB_API_URL = "https://api.github.com";

const REQUEST_TIMEOUT_MS = 10_000;

export interface GitHubClient {
  clientId: string;
  clientSecret: string;
  timeoutMs?: number;
  /** A test points them at a stand-in. */
  tokenUrl?: string;
  apiUrl?: string;
}

export interface GitHubIdentity {
  /** The account's numeric id, which a rename keeps. */
  sub: string;
  email: string;
  name: string;
  picture?: string;
}

export interface GitHubSignIn {
  /** Throws when GitHub refuses, redirects, or misses the deadline (`UnansweredError`). */
  exchangeCode(input: {
    code: string;
    codeVerifier?: string;
    redirectURI: string;
  }): Promise<Record<string, unknown>>;
  /** `null` without a verified primary address. Throws when GitHub's API refuses or is late. */
  identityOf(accessToken: string): Promise<GitHubIdentity | null>;
}

async function jsonOf(response: Response, what: string): Promise<unknown> {
  if (!response.ok) throw new Error(`GitHub's ${what} answered ${response.status}`);
  return response.json();
}

export function createGitHubSignIn(options: GitHubClient): GitHubSignIn {
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const apiUrl = options.apiUrl ?? GITHUB_API_URL;

  const read = async (path: string, accessToken: string) =>
    jsonOf(
      await fetchWithin(timeoutMs, `${apiUrl}${path}`, {
        headers: {
          authorization: `Bearer ${accessToken}`,
          accept: "application/vnd.github+json",
          "x-github-api-version": "2022-11-28",
          // GitHub refuses a request without one.
          "user-agent": "sign-in",
        },
        redirect: "manual",
      }),
      path,
    );

  return {
    async exchangeCode({ code, codeVerifier, redirectURI }) {
      const body = new URLSearchParams({
        code,
        redirect_uri: redirectURI,
        client_id: options.clientId,
        client_secret: options.clientSecret,
      });
      if (codeVerifier) body.set("code_verifier", codeVerifier);
      const answer = await jsonOf(
        await fetchWithin(timeoutMs, options.tokenUrl ?? GITHUB_TOKEN_URL, {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            accept: "application/json",
          },
          body,
          // The endpoint is fixed, so a redirect is never followed.
          redirect: "manual",
        }),
        "token endpoint",
      );
      // GitHub answers a refused code 200, with an `error`.
      if (!isObject(answer) || "error" in answer || typeof answer.access_token !== "string") {
        throw new Error("GitHub's token endpoint gave no access token");
      }
      return answer;
    },

    async identityOf(accessToken) {
      const [profile, emails] = await Promise.all([
        read("/user", accessToken),
        read("/user/emails", accessToken),
      ]);
      if (!isObject(profile) || typeof profile.id !== "number" || !Array.isArray(emails)) {
        return null;
      }
      const primary = emails.find((entry) => isObject(entry) && entry.primary === true);
      if (!isObject(primary) || primary.verified !== true || typeof primary.email !== "string") {
        return null;
      }
      const name =
        typeof profile.name === "string" && profile.name.trim() !== ""
          ? profile.name
          : typeof profile.login === "string"
            ? profile.login
            : "";
      return {
        sub: String(profile.id),
        email: primary.email.toLowerCase(),
        name,
        ...(typeof profile.avatar_url === "string" ? { picture: profile.avatar_url } : {}),
      };
    },
  };
}
