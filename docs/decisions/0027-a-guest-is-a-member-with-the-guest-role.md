# 0027. A guest is a member with the `guest` role, and a share opens what it names

- Status: accepted
- Date: 2026-12-06

## Context

Boardy lets a maker open one project or one board to someone outside the
organization, most often a client, by an address alone (Access). The template has one tenancy ([0013](0013-one-tenancy-organizations.md)):
every row belongs to an organization, every request names its active
organization, and the API refuses a person who is not a member of it.
A guest who is no member of anything could reach no row at all.

Two ways out. A tenancy of its own for guests: every read of a project, a
board, a screen or a comment learns a second path, outside the
organization's guard, and the isolation tests, the realtime stream filtered
by role and the audit log each gain a branch. Or a guest is a member of the
organization whose project was shared, with a role that opens nothing by
itself.

## Decision

A guest is a member of the organization of what was shared with them, with
the role `guest`. The role grants no act of `ORGANIZATION_PERMISSIONS` and
sees no project; each `share` row gives that member an access (`view`,
`comment`, `edit`) on one project or one board, and the guest reaches that
and nothing else. A member with a wider role holds their role's access
everywhere, and a share adds to it only where it is wider.

Sharing with an address that is no member yet records the share against
the address and sends the template's invitation, role `guest`, unless one
is already waiting for that address, which the new share follows: an
address has one invitation at a time, and every share waiting for it opens
when it is accepted. Sharing with a member, a guest included, records the
share against their membership and sends `access`' own email, since Better
Auth invites no member. Withdrawing a guest's last share in an organization
ends their `guest` membership there.

A person holds no organization until they create one. The template gives
every account an organization of its own at its first session and again
when it loses its last membership (`givePersonalOrganization`); Boardy
drops both: the onboarding's "first organization" creates it (ONB-01), a
guest skips it (ONB-03), and a person left with nothing lands on AUTH-14's
page.

The product's language keeps its meaning: in the interface and the specs a
guest "is no member" — they are never listed among the organization's
members, never counted, never shown its other projects. Only the code calls
their row a membership.

## Consequences

- Every route keeps the template's guard, the active organization and the
  isolation by organization; what a person may do on a project or a board
  is one function, `accessOf(person, project or board)`, in the `access`
  module, read by every module that serves one.
- `ORGANIZATION_ROLES` becomes `owner`, `admin`, `editor`, `commenter`,
  `viewer`, `guest`; `INVITATION_ROLES` gains `guest` for sharing alone,
  never offered in the members' settings.
- The realtime stream filters a guest's events by their shares, not by
  their role alone (`live`).
- A guest of several organizations switches between them as a member does;
  the sign-in's and onboarding's "no organization" reads "no organization
  where the person is more than a guest" (AUTH-10, AUTH-14, ONB-01, ONB-03).
- "Never listed, never counted" is held where the template reads members:
  a `guest` may call, of Better Auth's organization endpoints, only the
  switcher's (`list`, `set-active`), the invitation's (`get-invitation`,
  `accept-invitation`, `list-user-invitations`) and `leave`; every other,
  `get-full-organization` first, answers 404 to a guest. One query of
  `organizations`, its members without `guest`, feeds every count: the
  members' page, the account deletion's "sole owner of an organization
  others belong to", an announcement sent to an organization.
- The organization limit (ten per person) counts the organizations a person
  belongs to with a role other than `guest`.
- A session may have no active organization: then only the account's
  routes and the profile's `landing` answer.
