---
status: building
prefix: ONB
cells:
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

A person who came because they were given something, a share or an
invitation, becomes someone the others recognise: they give their name
alone and go straight to it. Who was invited nowhere begins with what they
want to make instead ([the start](../start/start.md)).

## Who may

A new account, once its first code is entered (`AUTH-05`), and only until
it finishes. Which form it sees is read from the account, never from the
link it followed: an account with no organization that holds a share or an
invitation waiting sees the short one; any other sees the start's first page
(`STA-01`).

## Rules and scenarios

### Every new account

- **ONB-01** Given a new account with no organization, no share and no
  invitation waiting, when the onboarding opens, then it is the start's
  first page (STA-01): what they want to make, and their name when their
  provider gave none. Sent, it finishes the onboarding in one change with
  their organization, named after them, a project and its board. Nothing is
  written before.
- **ONB-02** Given a name under 2 or over 100 characters
  (`LIMITS.personNameMin`, `LIMITS.personName`), when they choose to go on,
  then the field says so and nothing is written.
- **ONB-04** Given an account made through Google or GitHub, when the
  onboarding opens, then the name the provider gave is taken: the start does
  not ask it, and the short form's "Your name" holds it, to change.
- **ONB-05** Given an account that left before finishing, when it signs in
  again, then the same page opens again, holding only what the server has:
  the provider's name, if any.
- **ONB-07** Given either page, when they choose "Not you?" beside the
  address they are signed in with (behind "I have an invite" on the start's), then they are signed out and the
  sign-in page opens, nothing written.
- **ONB-09** Given the short form just finished, when the app's first page
  opens, then a wide window opens over it in two steps: the
  film of what Boardy does in the product's own player, "Continue"
  below and "Later" at its other end; then how their agent is linked,
  a few agents to choose among, the connector's address ready to copy and
  where it goes in the agent chosen, with "Back" and "Start".
  "Later", Escape or a press beside the window ask once, in the window
  itself, before it leaves. "Start" closes it under a burst of paper
  over the whole window and the word "Welcome!", the app held still a
  few seconds; for who asked for less motion, the word alone. It shows once,
  on the browser the onboarding was finished in; "Play the welcome again",
  at the foot of the preferences, shows it again. Who came through the start
  is never offered it: the start has shown them both.

### Someone given something

- **ONB-03** Given a new account with no organization that holds a share,
  when the onboarding opens, then it names who shared what, says what they
  may do there (look, comment or edit) and asks their name alone; "Open"
  writes it and opens the project's home as a guest sees it, or the board
  when a board was shared. With several shares, it names the one the link
  points to, else the last shared. No organization is made.
- **ONB-06** Given a new account with an invitation into an organization
  waiting, when the onboarding opens, then it names who invites them and
  into which organization and asks their name alone; "See the invitation"
  writes it and opens the invitation's answer. No organization of their own
  is made, so none counts against their limit. With a share and an
  invitation both waiting, the page names the one the link points to, else
  the invitation; the other stays waiting where it is.
- **ONB-08** Given a guest whose only share was withdrawn before they
  finished, when they choose "Open", then their name is kept and the page
  that says nothing is open to them any more opens (AUTH-14). Given an
  invitation withdrawn or expired before they finished, when they choose
  "See the invitation", then their name is kept and the invitation's answer
  says it no longer holds.

## Refusals

- An account never reaches a board before it has a name: the onboarding
  stands between the code and every page of the app until it is finished
  (ONB-05), with a way out by signing out (ONB-07).

## Out of scope

- Inviting others, creating a project or a board: the Home surface's, right
  after.
- A guest who later wants their own organization: the account's settings
  offer "Create an organization", as AUTH-14's page does; their shares stay
  as they are, a share and a role holding together
  (the wider one). Drawn with the Settings surface.
- A tour of the product.

## Open questions

None.
