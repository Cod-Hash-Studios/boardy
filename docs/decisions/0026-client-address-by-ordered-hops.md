# 0026. The client address is read hop by hop, each hop checked in its place and crossed once

- Status: accepted
- Date: 2026-11-27

## Context

Every per-address limit, the statistics' visitors and the sessions Better
Auth records read one client address. It reaches the API by one path:
Cloudflare, optionally, then the edge (Traefik), which always appends to
`X-Forwarded-For`, then the web server, then the API on the private network.
Each proxy appends the address it saw; any entry to the left of the ones our
own proxies wrote is whatever the client typed.

Two traps shape the choice:

- **Behind Cloudflare.** A Cloudflare Worker is a client whose address is
  one of Cloudflare's: across zones, Cloudflare names it
  `2a06:98c0:3600::103`, and appends it to an `X-Forwarded-For` the Worker
  wrote ("Cloudflare HTTP headers"). A walk that skips Cloudflare's ranges
  as trusted reads the entry the Worker forged.
- **A private hop that appends nothing** (an L4 balancer, Docker's userland
  proxy): a walk that trusts private addresses at any depth passes it and
  reads what the client wrote.

An address chosen twice, by the web and by the API, each under its own
settings, also counts every visitor as one address when the two disagree,
and lets an API reached directly believe a header its caller wrote.

## Decision

Hops in order, decided once, by the API's first middleware:

1. the socket peer: the client, unless it is loopback, link-local or a
   private address — the web server on the deployment's network — so an
   API reached directly reads no header;
2. the last entry of `X-Forwarded-For`, which the edge appended: the
   client, unless `TRUSTED_PROXIES` names a CDN (`cloudflare`, or its
   ranges) and holds this address;
3. then the entry that CDN appended: the client, never walked past.

The request then carries that one address under `X-Forwarded-For`, which
Better Auth reads with its defaults, and no other client-address header.
The web runs Next.js's own standalone server and relays the header as it
received it, on every request it sends the API, signed in or not.

## Options considered

- **A header named by configuration, its last entry taken**: wrong as soon
  as two proxies append, and trust is a setting rather than a fact about the
  peer.
- **A flat trusted set, walked from the right** (Express's `trust proxy` by
  addresses, Better Auth's `trustedProxies`): open to both traps above.
- **A hop count** (Express's number): the right shape, but the peer is not
  checked; Fastify removed it because "it cannot validate the immediate
  peer" and lets a direct client spoof the header.
- **Hops in order, each checked where it stands** (Fastify's trust
  function by address and hop; MDN's "Selecting an IP address" with known
  proxies). The topology is fixed by the template, so the hops are known.
- **Reading `CF-Connecting-IP`**, which Cloudflare recommends: the same
  address as the entry Cloudflare appended, through a second header to
  strip and trust.

## Consequences

- A Worker is a client like any other; a private hop that appends nothing
  makes every client one address, warned of once, never a client's choice.
- One path to the API: the edge, then the web, then the API. Neither the web
  nor the API is reachable around the edge, as Express's warning on hop
  counts requires, and the edge appends to `X-Forwarded-For`.
- Another container on the private network can still name a client: the
  private network is the boundary, as on any PaaS.
- Behind Cloudflare, the origin accepts Cloudflare alone through
  Authenticated Origin Pulls with a certificate of its own, or a Tunnel: an
  allowlist of Cloudflare's ranges still lets another account's Worker
  reach the origin directly and name a client: the `X-Forwarded-For` entry it
  forged is read as the client's address.
  The edge names Cloudflare's ranges in its `forwardedHeaders.trustedIPs`,
  or it deletes the `X-Forwarded-For` Cloudflare sent and every visitor
  counts as a Cloudflare address; behind a Tunnel, the edge's `trustedIPs`
  and `TRUSTED_PROXIES` name `cloudflared`'s address, the hop in front of
  the edge.
- A second CDN layer, or another depth, is a change to this walk.
