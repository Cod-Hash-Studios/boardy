# 0039. A tab shows the organization its address names

- Status: accepted
- Date: 2026-12-23

## Context

One organization was active at a time, held by the session. A request naming another was refused 409,
so a link to a board of another of one's organizations answered 404, and a switch in one tab moved
every other tab at its next request. Someone who works for an agency and for its clients has both open
at once.

Three things must hold together: a link opens whichever organization it leads to; two tabs show two
organizations, each reading, writing and following its own live, after a reload too; and nothing says
to who may not open a board that it exists.

## Decision

**The API acts in the organization a request names.** `ORGANIZATION_HEADER` names it; the session's
serves a request that names none; an agent link's own is the only one it may act in. The name grants
nothing: membership is read from `member` for that organization on each request, as it already was for
the session's. One the person is not in answers 403 `NO_ACTIVE_ORGANIZATION`, the same for one that
does not exist.

**A tab shows the organization its address names.** A project and a board say theirs: the server asks
`GET /api/v1/projects/{id}/organization` or `GET /api/v1/boards/{id}/organization`, which answers who
may open the target and the same 404 to everyone else. The pages that name neither (the home, the
recents, the notifications, the settings, the operator's area) carry `?org=<id>`, which the app's links
and its router add. An address that names none, from before or typed, opens where the session is and is
completed in place, so a reload keeps it. A person of one organization sees none of it: every address
of theirs opens there, so none names it.

**A switch moves its own tab.** It goes to the same page of the other organization, or to its home from
a project's, and tells the session, which decides where the next bare address opens.

## Options considered

- **Make the linked organization active on opening the link.** The smallest change, and the second tab
  breaks the first: the session holds one.
- **`/o/<slug>/…` before every address.** The clearest to read. It changes every address there is, the
  ones kept in e-mails, in agents' words and in bookmarks, each to be redirected for good, for what a
  board's id already says.
- **The organization kept in the tab's `sessionStorage`.** Addresses stay as they are, but the server
  draws the page before it can read it: a flash of the other organization at each load, and a link
  opened in a new tab loses it.
- **A slug in place of the id in `?org=`.** Shorter, and it changes with the organization's name.

## Consequences

- The addresses of the home, the recents, the notifications and the settings grow by an identifier for
  a person of several organizations. A project's and a board's stay as they were.
- A page about a project or a board costs one small read more, asked beside the session's.
- `ORGANIZATION_CHANGED` is gone. A page loaded before the release names the organization its session
  holds, and is answered; after a switch it goes on in its own, which is what it shows.
- A write made offline, sent again, or made as its page leaves lands in the organization that page
  showed, even if another is shown by then.
- An agent that signs in by itself is let into one organization, which its page says and lets a person
  of several choose.
- An announcement sent to one organization names it in its link, in the inbox, an email and a push alike.
- A person removed from an organization learns it at the tab's next request, said once, and lands on
  the home of one they are in.
- The answer « where is this board » is a read across organizations, the only one: held by
  `access-place.test.ts` and the isolation suite. It refuses in the same words a board that does not
  exist, one of an organization the person is not in, one archived and one not shared with a guest;
  the first two in as many statements, so time tells nothing either. The last two are in an
  organization of the person's own, and read their access there first, as every read of a board does.
- Held by `named-organization.test.ts` (the API), `organization-scope.test.tsx`,
  `shown-organization.test.tsx`, `organization-address.test.tsx` and `organization-writes.test.tsx`
  (the tab), and `two-organizations.spec.ts` (two tabs, end to end).
