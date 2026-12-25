import type { BetterAuthPlugin } from "better-auth";
import {
  createAuthorizationURL,
  getOAuth2Tokens,
  type OAuth2Tokens,
  type OAuth2UserInfo,
  type OAuthProvider,
} from "better-auth/oauth2";
import { unverifiedClaims } from "../../common/jwt";
import {
  APPLE_AUTHORIZATION_URL,
  type AppleWebClient,
  createAppleSignIn,
} from "../../integrations/apple";
import {
  createGitHubSignIn,
  GITHUB_AUTHORIZATION_URL,
  type GitHubClient,
} from "../../integrations/github";
import { createGoogleSignIn, GOOGLE_AUTHORIZATION_URL } from "../../integrations/google";
import {
  checkIdToken,
  type IdTokenClients,
  type IdTokenVendor,
} from "../../integrations/id-tokens";
import { boundedImage, boundedName } from "./profile-bounds";
import { signInOptions } from "./sign-in-options";

/**
 * Our own Google, Apple and GitHub providers (decision 0021): a code flow for the web, each
 * exchange within a deadline, and a phone's posted ID token for Google and Apple.
 *
 * They replace Better Auth's at the head of `socialProviders`: a `genericOAuth` provider
 * takes no token check of ours, and two providers cannot share the id `google`.
 */

export interface GoogleWeb {
  clientId: string;
  clientSecret: string;
  /** A test points it at a stand-in. */
  tokenUrl?: string;
}

export interface ProvidersConfig {
  google: { web: GoogleWeb | null; native: IdTokenClients | null };
  apple: { web: AppleWebClient | null; native: IdTokenClients | null };
  github: GitHubClient | null;
}

interface Profile extends Record<string, unknown> {
  sub: string;
}

/**
 * The profile a provider gives, its name and image bounded before they reach the user row: the
 * profile form's bounds (`request-guard.ts`) never see a sign-in's.
 */
function profileOf(sub: string, user: OAuth2UserInfo): { user: OAuth2UserInfo; data: Profile } {
  const { image, ...rest } = user;
  const kept = boundedImage(image);
  const bounded = { ...rest, name: boundedName(user.name ?? ""), ...(kept ? { image: kept } : {}) };
  // `accountSubject` reads the identity from `sub`.
  return { user: bounded, data: { sub, email: user.email ?? null } };
}

/** Joins the name Apple posts on its first authorization only. `""` for neither part. */
export function joinedName(name: { firstName?: string; lastName?: string } | undefined): string {
  return [name?.firstName, name?.lastName].filter(Boolean).join(" ").trim();
}

/** Reads claims unverified because Better Auth calls this right after `idToken.verify` checked the same token. */
function postedProfile(
  tokens: OAuth2Tokens & { user?: { name?: { firstName?: string; lastName?: string } } },
) {
  const claims = unverifiedClaims(tokens.idToken);
  if (!claims || typeof claims.sub !== "string" || typeof claims.email !== "string") return null;
  const name =
    joinedName(tokens.user?.name) || (typeof claims.name === "string" ? claims.name : "");
  return profileOf(claims.sub, {
    email: claims.email.toLowerCase(),
    emailVerified: claims.email_verified === true || claims.email_verified === "true",
    name,
  });
}

function tokenCheck(vendor: IdTokenVendor, clients: IdTokenClients) {
  return {
    verify: async (token: string, nonce?: string) =>
      (await checkIdToken(vendor, token, nonce, clients, signInOptions().keys[vendor])).valid,
  };
}

function googleProvider(config: ProvidersConfig["google"]): OAuthProvider<Profile> {
  const web = config.web;
  const exchange = web ? createGoogleSignIn(web) : null;
  return {
    id: "google",
    name: "Google",
    accountSubject: ({ profile }) => profile.sub,
    async createAuthorizationURL({ state, codeVerifier, redirectURI }) {
      if (!web)
        throw new Error("Google's redirect is not configured: GOOGLE_CLIENT_SECRET is unset");
      return createAuthorizationURL({
        id: "google",
        options: { clientId: web.clientId, clientSecret: web.clientSecret },
        authorizationEndpoint: GOOGLE_AUTHORIZATION_URL,
        scopes: ["openid", "email", "profile"],
        state,
        codeVerifier,
        redirectURI,
      });
    },
    async validateAuthorizationCode({ code, codeVerifier, redirectURI }) {
      if (!exchange) return null;
      return getOAuth2Tokens(await exchange.exchangeCode({ code, codeVerifier, redirectURI }));
    },
    async getUserInfo(tokens) {
      if (!tokens.accessToken) return config.native ? postedProfile(tokens) : null;
      const identity = exchange?.identityOf(tokens.idToken);
      if (!identity) return null;
      return profileOf(identity.sub, {
        email: identity.email,
        emailVerified: identity.emailVerified,
        name: identity.name ?? "",
        ...(identity.picture ? { image: identity.picture } : {}),
      });
    },
    ...(config.native ? { idToken: tokenCheck("google", config.native) } : {}),
  };
}

function appleProvider(config: ProvidersConfig["apple"]): OAuthProvider<Profile> {
  const web = config.web;
  const exchange = web ? createAppleSignIn(web) : null;
  return {
    id: "apple",
    name: "Apple",
    accountSubject: ({ profile }) => profile.sub,
    async createAuthorizationURL({ state, codeVerifier, redirectURI }) {
      if (!web)
        throw new Error("Sign in with Apple on the web is not configured: APPLE_WEB_* is unset");
      return createAuthorizationURL({
        id: "apple",
        options: { clientId: web.clientId },
        authorizationEndpoint: APPLE_AUTHORIZATION_URL,
        scopes: ["name", "email"],
        // Apple posts the answer when a scope is asked, the name beside the code on the first one.
        responseMode: "form_post",
        state,
        codeVerifier,
        redirectURI,
      });
    },
    async validateAuthorizationCode({ code, codeVerifier, redirectURI }) {
      if (!exchange) return null;
      return getOAuth2Tokens(await exchange.exchangeCode({ code, codeVerifier, redirectURI }));
    },
    async getUserInfo(tokens) {
      if (!tokens.accessToken) return config.native ? postedProfile(tokens) : null;
      const identity = exchange?.identityOf(tokens.idToken);
      if (!identity) return null;
      const posted = (tokens as { user?: { name?: { firstName?: string; lastName?: string } } })
        .user;
      return profileOf(identity.sub, {
        email: identity.email,
        emailVerified: identity.emailVerified,
        name: joinedName(posted?.name),
      });
    },
    ...(config.native ? { idToken: tokenCheck("apple", config.native) } : {}),
  };
}

function githubProvider(client: GitHubClient): OAuthProvider<Profile> {
  const github = createGitHubSignIn(client);
  return {
    id: "github",
    name: "GitHub",
    accountSubject: ({ profile }) => profile.sub,
    async createAuthorizationURL({ state, codeVerifier, redirectURI }) {
      return createAuthorizationURL({
        id: "github",
        options: { clientId: client.clientId },
        authorizationEndpoint: GITHUB_AUTHORIZATION_URL,
        scopes: ["read:user", "user:email"],
        state,
        codeVerifier,
        redirectURI,
      });
    },
    async validateAuthorizationCode({ code, codeVerifier, redirectURI }) {
      return getOAuth2Tokens(await github.exchangeCode({ code, codeVerifier, redirectURI }));
    },
    async getUserInfo(tokens) {
      if (!tokens.accessToken) return null;
      const identity = await github.identityOf(tokens.accessToken);
      if (!identity) return null;
      // A verified primary address alone: GitHub vouches for it as Google does with `email_verified`.
      return profileOf(identity.sub, {
        email: identity.email,
        emailVerified: true,
        name: identity.name,
        ...(identity.picture ? { image: identity.picture } : {}),
      });
    },
  };
}

export function idTokenSignIn(config: ProvidersConfig): BetterAuthPlugin {
  const providers: OAuthProvider<Profile>[] = [
    ...(config.google.web || config.google.native ? [googleProvider(config.google)] : []),
    ...(config.apple.web || config.apple.native ? [appleProvider(config.apple)] : []),
    ...(config.github ? [githubProvider(config.github)] : []),
  ];
  return {
    id: "id-token-sign-in",
    init: (ctx) => ({
      context: {
        socialProviders: [
          ...providers,
          ...ctx.socialProviders.filter((p) => !providers.some((ours) => ours.id === p.id)),
        ] as typeof ctx.socialProviders,
      },
    }),
  };
}
