---
status: building
prefix: SHR
cells:
  "HOME · Share · Main":
    scenarios: [SHR-01, SHR-02, SHR-03, SHR-04, SHR-05, SHR-06, SHR-07, SHR-08, SHR-09, SHR-10, SHR-11, SHR-12, SHR-13, SHR-14]
---

# Sharing a project or a board

## Intent

A maker opens a project or a board to someone outside the organization — a
client most of the time — with an email address alone, and decides what
they may do there.

## Who may

`owner`, `admin` and `editor` share, narrow and withdraw, never wider than
their own access; anyone gives up their own share (Access). A share that lets its holder change a project or a board opens
nobody else's: it neither shares, narrows nor withdraws.

## Rules and scenarios

- **SHR-01** Given a project's "Partager", when they type an address, pick
  "Peut regarder", "Peut commenter" or "Peut modifier" and choose "Inviter",
  then the person gets an email whose link opens the project once signed
  in (AUTH-09), and is listed under "Qui a accès".
- **SHR-02** Given a board's "Partager", then the same holds for the board
  alone.
- **SHR-03** Given a text that is not an address, then the field says so and
  nothing is sent.
- **SHR-04** Given an address that is already a member whose role gives as
  much or more, then the page says the share adds nothing, and it is
  recorded all the same.
- **SHR-05** Given a person listed, when they change their access or
  withdraw it, then it holds at once; withdrawn, an open board closes for
  them, and the invitation of someone not in yet opens nothing once their last
  share is.
- **SHR-06** Given "Copier le lien", then the address of what is shared is
  copied, the project's or the board's; only people with access open it.
- **SHR-07** Given a `viewer` or a `commenter`, then the list shows who has
  access, with no way to invite or change. A guest has no "Partager" at all,
  whatever their access on the project or the board: someone from outside
  never brings others into an organization's project, and the API answers
  them their own share alone (decided 2026-12-07, after the approved
  artboard).
- **SHR-08** Given the person who shared leaving the organization, then the
  shares they gave stay.
- **SHR-09** Given a guest, when they choose "Quitter ce projet" in the
  project's menu, then their share ends and the project leaves their home.

- **SHR-10** Given a board's public link (BRD-41), when its reader chooses
  "Demander à modifier", then, signed out, a dialog over the board signs
  them in (their address, then the code), and the request goes on once
  signed in, the board still open behind it.
- **SHR-11** Given a signed-in reader who may already change the board, as
  a member or by a share, then the board opens in the editor instead.
- **SHR-12** Given a reader whose address has an invitation waiting (into
  the board's organization, or a share of the board or of its project),
  then they are offered to accept it first; accepted, the board opens.
- **SHR-13** Given none of that, then those who may share the board are
  told in the app and by email, once a day for one person and one board; the
  reader reads "Demande envoyée", and asking again says it was sent already.
- **SHR-14** Given a request, when one of them opens it from the app or the
  email, then the board's "Partager" opens on the reader's address, filled
  in, with "Peut modifier" chosen (never wider than their own access), and
  "Inviter" shares the board as SHR-01 and SHR-04 say, the reader told the
  same way. A request left alone tells the reader nothing.

"Qui a accès" lists the organization's members as one line, each by their
own role, and the guests one by one with their access; an agent is never
listed, its access being its person's (Agents).

A share given to a guest while the project or the board it names is purged
goes with it, and with the guest's membership if it was their last: accepted
as consistent, the purge being the later act (decided 2026-12-07). A
restore that meets its board's purge on a lock is answered 503 and tried
again by the client, three times at most.

## Refusals

- A share wider than the sharer's own access: the wider choices are not
  offered.
- Many invitations from one account: the template's throttles refuse past
  their bound, with the page's sentence.
- Another's share withdrawn by a guest, a `viewer` or a `commenter`, even one
  who may change the project or the board: refused, the share kept.
- A request through a link turned off: the board is not found.
- Many requests from one account: refused past a bound, with the page's
  sentence.

## Out of scope

- A link anyone can open without being invited: `Later`.

## Open questions

None.
