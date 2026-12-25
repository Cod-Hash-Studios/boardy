# 0005. Google sign-in through a provider with deadlines

- Status: accepted; its `genericOAuth` provider replaced, and its refusal of a posted ID token lifted, by 0021
- Date: 2026-10-25

## Context

Every outbound request the system sends has a deadline (`fetchWithin`), so a
slow vendor cannot hold a request open. Better Auth's built-in Google provider
exchanges the authorization code with its own HTTP client, with no deadline
and no way to pass one, and decodes the ID token without checking its claims.

## Options

- Keep the built-in provider and accept an unbounded call.
- Better Auth's `genericOAuth` plugin, with our own code exchange.
- Patch Better Auth.

## Decision

`genericOAuth`, keeping the provider id `google` and its callback, with the
code exchange through `fetchWithin` and the ID token's claims checked as
OpenID Connect Core §3.1.3.7 requires (issuer, audience, expiry, age). Linked
accounts keep working; the state, PKCE and account-linking rules stay Better
Auth's.

## Consequences

- The exchange answers within its deadline or fails the sign-in.
- Signing in by posting an ID token, which no screen does, is refused.
- An upgrade of Better Auth is checked against this provider's tests.
