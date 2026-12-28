---
status: building
prefix: STA
cells: {}
---

# The start

## Intent

A new person says what they want to make, picks what they like, and sees
their own AI draw it, before they learn that a board exists. The plan they
already pay for draws: the desktop app finds it on their machine by itself.

## Who may

Whoever signs in for the first time and was invited nowhere. A person
invited keeps the onboarding's one page (ONB-01 to ONB-08) and lands on what
was shared with them.

## Rules and scenarios

### What is asked first

- **STA-01** Given a first sign-in with no invitation, then the page asks
  "What are we making?" over one field, and nothing else is asked: the
  organization is named after the person, and renamed from its settings.
- **STA-02** Given a provider that gave no name, then nothing asks for it: they
  are called after their address, and say otherwise in their account.
- **STA-03** Given one of the four pictures under the field, a site, an app,
  a brand, a visual, when they press it, then the field starts with an example
  of it that they may change.
- **STA-04** Given their words sent, then a project and its board are made,
  named after the words, and the references open.

- **STA-24** Given words sent from the landing's field before signing in, when
  they sign in for the first time, then the start begins with those words and
  the references open, with nothing asked again. Only written there, not sent,
  the words wait in the field.
  The sign-in shows them their words, and says that an address keeps them.
- **STA-25** Given the same words and a person who has an organization already,
  then a project and its board are made in the organization they have open, and
  the start opens at the references. The start that went on before is over, its
  board kept.

### References

- **STA-26** Given the references, then they are the library's, the nearest to
  the person's words first, then others, and always those attached already, on
  the home or before; a server with no library shows the pictures the page
  carries.
- **STA-05** Given the references, when they press one, then it is attached
  whole, over their words, and pressed again it is taken back. Nothing asks
  what they like in it, and nothing is ever written in their words.
- **STA-06** Given "Paste a link", when they paste an address, then it is
  attached, and the agent may read that page, and the sites their own words
  name, alone.
- **STA-07** Given an image dropped anywhere on the page, then it is theirs
  alone and is attached.
- **STA-08** Given "Skip" under the references, then the start goes on with
  the words alone; from the app's step on, "Skip" leaves the start for good
  and opens the board.
- **STA-09** Given pictures chosen or dropped, then they are on the board, in
  a section of their own, before the agent starts; what each does best, and
  the pages pasted, go to the agent with the words, which takes what serves.

### The app

- **STA-10** Given a Mac's browser where no agent is hosted (HST-04), then the page
  offers the app for its processor, and says that Windows and Linux are coming soon.
- **STA-11** Given Windows, Linux or a phone, then the browser's way comes
  first and the app is said to come.
- **STA-12** Given the app downloaded, then the page offers to open it, and
  says it picks up here.
- **STA-13** Given "Stay in the browser", then the address to paste in the
  agent they use is shown, and the board opens.

### Picking up

- **STA-14** Given a start left at any step, when the person signs in the app
  it sent them to, then the same step opens, with their words and their
  references. In a browser the home opens as ever, never the start by itself: its
  board is the first of their recent ones, and the start's own address goes on.
- **STA-15** Given a link to a board or a project, then it opens, whatever
  the start's step.
- **STA-16** Given a start ended or left for good, then it never comes back
  by itself.

### Who draws

- **STA-17** Given the app, then it lists the agents found on the machine,
  each with the plan it says it has; the first that is ready is chosen.
- **STA-18** Given an agent installed but signed out, then the line says so,
  with the command that signs it in.
- **STA-19** Given none, then the page says so, leads to where each is
  installed, and looks again when the window is back in front.
- **STA-20** Given "Use an API key", then the key is kept by the machine's
  own safe and drawn with, and no server of the product ever receives it.
- **STA-21** Given "Draw it", then the app asks once, in a window of its own,
  whether that agent may be started.
- **STA-27** Given the agent started, then it draws nothing yet: it reads the
  words, the references and the site they name, says in a sentence or two what
  it understood, and asks one to three things it misses, in the person's
  language, each with answers to press. Any may be left unanswered, more may
  be written, and "Draw it now" passes over them all. With nothing to ask, it
  draws. Then the board opens and fills under the person's eyes. An app made
  before this draws at once.

### From the home

- **STA-28** Given a member who may make a board, then their home, where a sign-in
  leads, asks "What are we making?" over the start's own field, with or without
  a board yet. Under it, their last boards in one row, then a few pictures of the
  library. Sent, it begins another start in the organization they have open
  (STA-25), which opens at the references. Who may make nothing is led to the
  recent boards (BRD-49).
- **STA-29** Given that field, then a picture of the library is attached by a press
  and taken back by another; "+" offers the library, an image and a link; an
  image is dropped or pasted there too. What is attached goes with the words, and
  is found again on the way back from the library. An image is on the board before
  the start opens (STA-09).
- **STA-30** Given what is attached that could not follow the words, then the home
  says so, and sent again it goes on with the same board: never a second one.

## Refusals

- **STA-22** Given a page of another origin, a frame, or a screen of a board,
  then the machine's agents are out of its reach.
- **STA-23** Given an agent started by the app, then it has the board's tools
  and the pages the person pasted, and nothing of the machine: no file, no
  command, none of the person's other connectors.

## Out of scope

The library of references itself and its search (`../library/library.md`), its
collections. What the
agent says while it draws, beside the board (`agents/agent-links.md`).

## Open questions

None.
