---
status: building
prefix: ONB
cells:
  "ONB · Onboarding · Main":
    scenarios: [ONB-01, ONB-02, ONB-04, ONB-05, ONB-07, ONB-09]
    entry: ["a new account with no organization, no share and no invitation waiting, after its first code (AUTH-05), and at each sign-in until it is finished (ONB-05)"]
    not_drawn:
      - "Loading: Continuer shows its spinner — ONB-01"
      - "Error, a name or an organization's name under 2 or over 100 characters: the field says so — ONB-02"
      - "Signed in with Google or GitHub: Ton nom holds the provider's name — ONB-04"
      - "Continuer leads to the new organization's home, empty, which the Home surface draws — ONB-01"
  "ONB · Onboarding · Guest":
    scenarios: [ONB-02, ONB-03, ONB-04, ONB-05, ONB-06, ONB-07, ONB-08]
    entry: ["a new account with no organization that holds a share or an invitation waiting, however it signed in (ONB-03)"]
    not_drawn:
      - "A board shared rather than a project: the heading and the button name the board — ONB-03"
      - "Access view or edit: the line says what the guest may do — ONB-03"
      - "Several shares: the heading names the one the link points to, else the last shared — ONB-03"
      - "Invited into an organization rather than shared: the inviter and the organization, Voir l'invitation — ONB-06"
      - "The share withdrawn before Ouvrir: the name kept, then AUTH-14's page — ONB-08"
      - "A share and an invitation both waiting: the heading names the link's target, else the invitation — ONB-06"
      - "The invitation withdrawn or expired before Voir l'invitation: the name kept, then the invitation's refused answer — ONB-08"
      - "Signed in with Google or GitHub: Ton nom holds the provider's name — ONB-04"
      - "Ouvrir Pomelo leads to the project's home as a guest sees it, drawn with the Home surface — ONB-03"
      - "Error, a name under 2 or over 100 characters: the field says so — ONB-02"
---

# Onboarding

## Intent

A new account becomes someone the others recognise, and a maker gets a
place for their projects, in one short page, before their first board. A
person who came because they were given something — a share, an
invitation — gives their name alone and goes straight to it.

## Who may

A new account, once its first code is entered (`AUTH-05`), and only until
it finishes. Which form it sees is read from the account, never from the
link it followed: an account with no organization that holds a share or an
invitation waiting sees the short one; any other sees the maker's.

## Rules and scenarios

### A maker

- **ONB-01** Given a new account with no organization, no share and no
  invitation waiting, when the onboarding opens, then it asks their name
  and their first organization's name; "Continuer" writes both in one
  change, the account the organization's `owner`, and opens its home,
  empty, ready for a first project. Nothing is written before "Continuer".
- **ONB-02** Given a name or an organization's name under 2 or over 100
  characters (`LIMITS.personNameMin`, `LIMITS.personName`,
  `LIMITS.organizationNameMin`, `LIMITS.organizationName`), when they choose
  to go on, then the field says so and nothing is written.
- **ONB-04** Given an account made through Google or GitHub, when either
  form opens, then "Ton nom" already holds the name the provider gave,
  which they may change.
- **ONB-05** Given an account that left before finishing, when it signs in
  again, then the same form opens again, holding only what the server has:
  the provider's name, if any.
- **ONB-07** Given either form, when they choose "Ce n'est pas toi ?" beside
  the address they are signed in with, then they are signed out and the
  sign-in page opens, nothing written.
- **ONB-09** Given the onboarding just finished, when the app's first page
  opens, then a wide window opens over it in two steps: the
  film of what Boardy does in the product's own player, « Continuer »
  below and « Plus tard » at its other end; then how their agent is linked,
  a few agents to choose among, the connector's address ready to copy and
  where it goes in the agent chosen, with « Retour » and « Commencer ! ».
  « Plus tard », Escape or a press beside the window ask once, in the window
  itself, before it leaves. « Commencer ! » closes it under a burst of paper
  over the whole window and the word « Bienvenue ! », the app held still a
  few seconds; for who asked for less motion, the word alone. It shows once,
  on the browser the onboarding was finished in; « Rejouer la présentation »,
  at the foot of the preferences, shows it again.

### Someone given something

- **ONB-03** Given a new account with no organization that holds a share,
  when the onboarding opens, then it names who shared what, says what they
  may do there (look, comment or edit) and asks their name alone; "Ouvrir"
  writes it and opens the project's home as a guest sees it, or the board
  when a board was shared. With several shares, it names the one the link
  points to, else the last shared. No organization is made.
- **ONB-06** Given a new account with an invitation into an organization
  waiting, when the onboarding opens, then it names who invites them and
  into which organization and asks their name alone; "Voir l'invitation"
  writes it and opens the invitation's answer. No organization of their own
  is made, so none counts against their limit. With a share and an
  invitation both waiting, the page names the one the link points to, else
  the invitation; the other stays waiting where it is.
- **ONB-08** Given a guest whose only share was withdrawn before they
  finished, when they choose "Ouvrir", then their name is kept and the page
  that says nothing is open to them any more opens (AUTH-14). Given an
  invitation withdrawn or expired before they finished, when they choose
  "Voir l'invitation", then their name is kept and the invitation's answer
  says it no longer holds.

## Refusals

- An account never reaches a board before it has a name: the onboarding
  stands between the code and every page of the app until it is finished
  (ONB-05), with a way out by signing out (ONB-07).

## Out of scope

- Inviting others, creating a project or a board: the Home surface's, right
  after.
- A guest who later wants their own organization: the account's settings
  offer "Créer une organisation", as AUTH-14's page does; their shares stay
  as they are, a share and a role holding together
  (the wider one). Drawn with the Settings surface.
- A tour of the product.

## Open questions

None.
