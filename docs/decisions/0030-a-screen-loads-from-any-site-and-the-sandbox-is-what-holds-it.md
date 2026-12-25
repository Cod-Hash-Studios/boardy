# 0030. A screen loads from any site over https, and the sandbox is what holds it

- Status: accepted
- Date: 2026-12-10

## Context

A screen is HTML an agent or a person wrote. Until now it loaded from its
own origin alone: its policy named no other host, so a page written
elsewhere (a library from a CDN, an image by its address, a Google Fonts
link) showed unstyled, and every file had to be sent as an asset first. The
owner asked for screens that behave "as HTML does", the most open the
product can be: any Google Fonts family first (2026-12-09), then scripts and
images of other sites.

What the closed policy bought was one thing: nothing a screen held could
leave it. It never kept a screen's script from running, inline scripts
being allowed.

## Decision

A screen's policy lets it load scripts, styles, images, fonts and media
from any site over `https`, and send requests to any (`screenPolicy()`,
`apps/api/src/modules/screens/origin.ts`). What holds a screen is its
sandbox, unchanged: an origin of its own with no session, no cookie and no
storage, `allow-scripts` alone, no frame inside it, no form sent, no top
navigation.

The renderer still has no way out. A file of another site is read for it by
the API, through the public web's door (`publicFile()`,
`integrations/site-icon`): a public name over `https` on its own port, every
address it resolves to public, the request sent to the address checked, each
redirect held the same. A drawing reads at most 80 such files of 8 MB,
within 8 seconds, a site is asked at most 600 times a minute, and what was
read is held ten minutes (`modules/screens/outside.ts`). The page in the renderer sends
nothing itself: a request that is no `GET` is refused.

A Google Fonts sheet stays served from the screens' own origin (`withOwnFonts()`).

## Options considered

- **Keep the origin closed, and mirror what a screen names when it is
  written.** Nothing leaves at view time, but a script that builds its
  addresses, a library that loads its own parts and a request to an API never
  work, and the owner's words were "that we can do everything".
- **A list of allowed hosts** (the large CDNs). It keeps images by address
  out, which pasted pages use most, and a list is a rule a person meets by
  surprise.
- **Any site over https, the sandbox holding** (chosen). It is what a page of
  the web does, and what the sandbox was built for.

## Consequences

- A screen can now send what it holds to another site: its own content, and
  its address, which reads its board's screens for an hour. A library a
  screen links is trusted with that board, as on any website. An agent
  turned by what it read can write an image address that carries data out
  when the screen is seen.
- A visitor's browser reaches the sites a screen names: their address is
  seen there, as on any page.
- The screens' origin is a host of the product's own domain. A screen that
  imitates a sign-in can now send what is typed in it; a report of abuse is
  answered by removing the board, and the origin belongs on a registrable
  domain of its own before the product opens to anyone.
- The API reads addresses a screen names. The door's tests hold that none is
  the server's own network's (`apps/api/tests/unit/integrations/site-icon.test.ts`).
