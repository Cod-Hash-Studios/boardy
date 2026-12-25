---
status: building
prefix: ARC
cells:
  "SET · Archives · Main":
    scenarios: [ARC-01, ARC-02, ARC-03, ARC-04, ARC-05, ARC-06, ARC-07]
---

# The archives

## Intent

Nothing a person or an agent deletes is lost on the spot: it waits 30
days, restorable to where it was (Deletion).

## Who may

`owner`, `admin` and `editor` restore; `owner` and `admin` alone delete for
good. An agent does neither: what it archived, a person brings back. A board's
versions are another matter (`docs/features/versions/history.md`).

## Rules and scenarios

- **ARC-01** Given nothing archived, then the page says so.
- **ARC-02** Given an item, when they choose "Restaurer", then it returns
  where it was, with what it held. A screen whose path another took while it
  waited with its page, its zone or its section comes back beside it, under
  the first free name (`home-2.html`), both contents whole; one deleted alone
  asks that the other be renamed first.
- **ARC-03** Given an item whose project or page is archived too, then
  "Restaurer" says to restore that first.
- **ARC-04** Given "Supprimer pour de bon", then a confirmation says it
  cannot be undone and that the versions lose it too; confirmed, it is
  erased everywhere.
- **ARC-05** Given an `editor`, then only "Restaurer" is offered; a
  `viewer`, a `commenter` or a guest has no archives page.
- **ARC-06** Given each item, then it says what it was, where, who deleted
  it and how many days are left.
- **ARC-07** Given 30 days past, then the item leaves the archives.

## Refusals

- An agent asking to delete for good or to empty the archives: refused.

## Out of scope

- Emptying the archives in one move: not offered.

## Open questions

None.
