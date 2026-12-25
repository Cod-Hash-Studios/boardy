# 0021. Google, Apple and GitHub sign-in through providers of our own, by a bounded code exchange or a posted ID token

- Status: accepted
- Date: 2026-11-21

## Context

Every outbound request the system sends has a deadline (`fetchWithin`), so a
slow vendor cannot hold a request open. Better Auth's built-in Google
provider exchanges the authorization code with its own HTTP client, with no
deadline and no way to pass one, and fetches Google's keys on every sign-in,
with no deadline and no cache.

The web signs in to Google by the code flow. The native app signs in with
the platform's own sheet, Apple's and Google's, which hands it an ID token
and no code: a redirect through a browser would bring the session back by a
link to the app's scheme, which another app can claim. An app offering
Google Sign-In on iOS must offer Sign in with Apple beside it (App Store
Review Guideline 4.8).

The web offers Apple and GitHub beside Google. Better Auth's built-in Apple
and GitHub providers exchange the code, and GitHub's reads the account, with
no deadline either; GitHub's takes the first address when none is primary
and vouches for whatever address the profile shows. Apple on the web differs
from Google in three ways: its client secret is a JWT the team signs with a
Sign in with Apple key, which lives six months at most; it posts its answer
to the callback as a form from its own origin whenever a scope is asked; and
it posts the person's name beside the code on the first authorization alone,
never in the token.

## Decision

Providers of our own, registered as Better Auth's plugins register theirs:
Google and Apple with a bounded code exchange for the web and a token check
for the app, GitHub with the web's exchange alone.

- The web keeps Google's code flow, the provider id `google`, its callback
  and its accounts. The code is exchanged through `fetchWithin`, and the
  exchanged ID token's claims are checked as OpenID Connect Core §3.1.3.7
  requires (issuer, audience, expiry, age). The state, PKCE and
  account-linking rules stay Better Auth's.
- Apple's web flow keeps the provider id `apple` and its `sub`, which Apple
  keeps across a team's Services ID and its apps, so the web and the phone
  find one account. The client secret is signed for each exchange and
  lives five minutes. The form Apple posts to `/callback/apple` passes the
  API's JSON and CSRF guards, that path and method alone: Better Auth only
  turns it into a GET of the same callback, where the state is checked. The
  name it posts is kept on the account's creation; a later sign-in posts
  none and changes nothing.
- GitHub is OAuth 2.0 without an ID token: its exchange and its two reads
  of the account, the profile and the addresses, go through `fetchWithin`,
  and the address is the account's primary one, only once GitHub verified
  it; without one, nobody is signed in. Its `sub` is the account's numeric
  id, which a rename keeps.
- Every provider vouches for an address as Google does, and Better Auth's
  account-linking rules decide alike: a provider's unverified address, or
  an account whose own address is unproven, links nothing.
- A posted ID token is accepted once its signature is checked against the
  vendor's published keys, fetched within a deadline and kept for an hour by
  the key set, the algorithm pinned, and its issuer, an audience of the
  configured clients, its expiry and age and a nonce checked: the request
  carries the nonce, the token its hash, so a token captured alone cannot be
  posted back.

## Options considered

- **Better Auth's built-in providers**: an unbounded code exchange, and keys
  fetched on every sign-in; GitHub's trusts an address that is not the
  verified primary one.
- **Better Auth's `genericOAuth` plugin, with our own code exchange**:
  bounded on the web, but it takes no token check of ours, so the app's
  posted token is refused.
- **Built-in Google and Apple providers, each given a token check of ours**:
  Google would then have two providers of one id, the web's bounded one and
  the native one; the first one listed wins, and a second id gives one Google
  account two sign-in rows.
- **The code flow everywhere, the app signing in to Google in a browser**:
  the session comes back in a redirect's query to the app's scheme, which
  needs verified app links first, and Apple's sheet goes unused.
- **Patching Better Auth**: a fork of its source to carry on every upgrade.
- **Providers of our own**, as above.

## Consequences

- The web's exchange answers within its deadline or fails the sign-in.
- An outage of a vendor's keys refuses a sign-in as unavailable, never as a
  bad token.
- The providers are ours to keep in step with Better Auth's provider
  interface: an upgrade is checked against their tests.
- A deployment names the client ids a token may be addressed to, Google's
  and Apple's, each turned on by its own; and, for the web, Google's
  secret, Apple's Services ID, team, key id and key, and GitHub's OAuth
  app, each button shown once its own are set.
- A Sign in with Apple key revoked at Apple fails every web sign-in by
  Apple until a new one is set; no secret is kept to expire.
- Better Auth trusts the native app's scheme as an origin when the
  deployment names one, beside the web app's own: the native app's sign-in
  returns to it. A browser never sends that origin, so the single browser
  origin of [0014](0014-no-cross-origin-browser.md) holds.
