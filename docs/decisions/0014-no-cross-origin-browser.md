# 0014. The browser reaches the API only through the web app, with no CORS

- Status: accepted
- Date: 2026-11-04

## Context

The session lives in a cookie. With the API on another origin, the cookie
needs `SameSite=None`, CORS with credentials, and a CSRF defence of its own;
the API's address is public and the CSP must allow it.

An opt-in for a client on another origin — a list of origins allowed to call
the API cross-origin, and a list of extra origins Better Auth trusts — costs
the CORS middleware, two variables, their validation and their tests, and a
second answer to "which origins does the API trust". A native app sends no
`Origin` a browser enforces, so it needs no CORS; a second web front end is a
second origin with its own proxy.

## Decision

One origin. The web app proxies `/api/*` to the API, which listens on a
private address. The browser sees one origin, so the session cookie stays
`SameSite=Lax`, and the API serves no CORS headers. Better Auth trusts the
origin of its own URL, the web app's, and no other browser origin; the API's
CSRF guard accepts the same origin. The native app's scheme is trusted too
when a deployment names one ([0021](0021-sign-in-by-a-posted-id-token.md)): a
browser never sends that origin.

## Options considered

- **The browser calls the API's origin directly, with CORS**: no extra hop,
  at the cost of a cross-site cookie, a CSRF defence of its own, and a public
  API the CSP must allow.
- **One origin, with an opt-in for others**: a browser client on another
  origin works by setting a variable, at the cost of a second trust list
  every change to the guards must keep right.
- **One origin, no opt-in**: the browser reaches the API only through the
  web app's proxy.

## Consequences

- One extra hop per call, inside the private network.
- The proxy forwards the client address, the request id and the trace context,
  and answers 502 or 504 itself when the API is unreachable or slow.
- A browser client on another origin is not served: it calls the API through
  a backend of its own, or the decision is taken again in a new record.
- A native client is held to no origin a browser enforces: it calls the API
  through the web app's proxy too, with no CORS to configure.
