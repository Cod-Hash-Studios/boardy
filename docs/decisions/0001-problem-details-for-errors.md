# 0001. Errors as RFC 9457 Problem Details

- Status: accepted
- Date: 2026-10-24

## Context

Every client — the web app, a future mobile app, a partner — has to tell one
refusal from another without parsing prose, and show the person a sentence in
their own language. An ad hoc error body differs per endpoint and invites
clients to display the server's message.

## Decision

RFC 9457, with the extension `code` from one registry (`ERROR_CODES`), each
code bound to one status (`STATUS_OF`), and `issues` locating each validation
failure as an RFC 6901 pointer in its part of the request. It is the IETF
standard, generic clients and gateways read it, and the closed code list lets
a client map each code to its own sentence.

## Options considered

- An ad hoc `{ error, message }` body.
- RFC 9457 Problem Details (`application/problem+json`), with a closed list of
  codes as an extension.
- Each provider's own shape (Google's, Stripe's).

## Consequences

- One builder (`problemDetails()`) serves every error, the web proxy's own
  included; a new code is registered with its status.
- Clients never show `detail`; at 500 and above the body carries the code
  and a generic `detail` that says nothing of the fault, which is logged.
- Better Auth's routes (`/api/auth/*`) answer its own body, which its client
  reads: two shapes to map.
