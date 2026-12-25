# 0003. The browser reaches the API through the web app

- Status: superseded by 0014
- Date: 2026-10-24

## Context

The session lives in a cookie. With the API on another origin, the cookie
needs `SameSite=None`, CORS with credentials, and a CSRF defence of its own;
the API's address is public and the CSP must allow it.

## Options

- The browser calls the API's origin directly, with CORS.
- The web app proxies `/api/*` to the API, which listens on a private address.

## Decision

The web app proxies `/api/*` to the API. The browser sees one origin, so the
session cookie stays `SameSite=Lax`, no CORS is enabled by default, and the
API is not exposed to the internet.

## Consequences

- One extra hop per call, inside the private network.
- The proxy forwards the client address, the request id and the trace context,
  and answers 502 or 504 itself when the API is unreachable or slow.
- A client on another origin (a mobile app) needs `CORS_ORIGIN` or calls the
  API through its own backend.
