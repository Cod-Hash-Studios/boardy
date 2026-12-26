---
status: building
prefix: MEM
cells:
  "SET · Members · Main":
    scenarios: [MEM-01, MEM-02, MEM-03, MEM-04, MEM-05, MEM-06, MEM-07, MEM-08, MEM-09, MEM-10, MEM-11, MEM-12, MEM-13, MEM-14, MEM-15]
---

# The organization and its members

## Intent

Who belongs to the organization and with which role, in one page: the
template's members, with Boardy's roles.

## Who may

`owner` and `admin` rename the organization, invite, change roles and
remove; every member sees the list.

## Rules and scenarios

- **MEM-01** Given the page, then it shows the organization's name, its
  members with their role and when they were last seen.
- **MEM-02** Given "Inviter quelqu'un", an address and a role — "Administre
  l'organisation", "Peut modifier", "Peut commenter", "Peut regarder" —
  then an invitation is sent, valid 30 days (`LIMITS.invitationHours`),
  and listed until answered.
- **MEM-03** Given a member, when an `owner` or an `admin` changes their
  role, then it holds at once on every project.
- **MEM-04** Given a member removed, then their role ends and the shares
  they hold in the organization are withdrawn (Access).
- **MEM-05** Given the sole `owner`, then they cannot remove themselves nor
  lose the role.
- **MEM-06** Given an `editor`, a `commenter` or a `viewer`, then the page
  shows the list alone.
- **MEM-07** Given the language switch or "Se déconnecter", then the
  interface changes language, or the person is signed out.
- **MEM-08** Given the organization's settings, when an `owner` or an
  `admin` chooses an image, then it is drawn again small in their browser
  (256 pixels a side at most, a WebP or a PNG) and becomes the
  organization's logo, shown beside its name wherever the organization is,
  the sidebar's switcher included; "Retirer" gives its initials back. The
  API reads the picture from its bytes (a PNG, a JPEG or a WebP, 40 kB and
  512 pixels a side at most) and keeps it with the organization's row, so
  nothing else is stored or signed for it. Sent against the revision read,
  as the name is.

Several organizations, one person (decision 0039):

- **MEM-09** Given a link to a board, a page or a screen of it, its
  prototype, its dev view, its components, its survey, or to a project of
  any organization the person is in, then it opens at once in that
  organization, whichever they used last: an address pasted, an agent's
  link, an e-mail's, a notification's, « Ouvrir » after a copy.
- **MEM-10** Given two tabs on two organizations, then each reads, writes,
  follows live and reloads in its own, and neither moves nor says anything
  when the other switches. What the person did in one lands in that one
  however late it is sent, another shown since.
- **MEM-11** Given the switcher, when the person picks another
  organization, then this tab alone shows it: the same page of it, or its
  home from a project's, with its folders, its members and its logo, never
  the ones just left. Back and forward show each page in its own
  organization. Whoever is in one alone never sees it in an address.
- **MEM-12** Given a board, when the person leaves it, then they are in its
  project, or in the home of its organization.
- **MEM-13** Given a link to a project or a board that does not exist, or
  that this account may not open, then the page says so in the same words
  for both, names the account signed in and leads to the person's own
  boards.
- **MEM-14** Given a person removed from the organization a tab shows, or
  that organization deleted, then the tab says so once at its next request
  and shows the home of one they are in.
- **MEM-15** Given an organization at its bound of screens or of files, then a window says so to its
  members: what it holds of each, that nothing more can be added while what
  is there stays, and the number to call for more room (`BOUNDS_PHONE`; with
  none, whoever hosts this Boardy). It opens each time a write of theirs is
  refused, about the organization written in, and once a day on a browser
  when the organization is found full, which is how a person learns what
  their agents were refused. A guest, who may not read the bounds, reads the
  refusal's sentence alone. The agent is told the same figures and number,
  to tell its person, neither to try again nor to remove anything; several
  new screens with no room for all are refused before the first is written.

## Refusals

- A logo that is no PNG, JPEG or WebP, or too heavy: refused, the one it
  had kept.
- A request in an organization the person is not in, or no longer: refused,
  the same whether it exists (`NO_ACTIVE_ORGANIZATION`).
- The template's: an invitation to an address already a member, too many
  invitations, an organization past ten for one person.

## Out of scope

- Billing: no plan in the beta.

## Open questions

None.
