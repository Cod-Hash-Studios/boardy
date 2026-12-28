---
status: building
prefix: CMT
cells:
  "BOARD · Comments · Main":
    scenarios: [CMT-01, CMT-02, CMT-03, CMT-04, CMT-05, CMT-06, CMT-07, CMT-08, CMT-09, CMT-10, CMT-11, CMT-12, CMT-13, CMT-14, CMT-15, CMT-16, CMT-17]
---

# Comments

## Intent

A remark pinned on a screen, answered in its thread, and handed to the
agent so the screen changes without anyone redrawing it.

## Who may

Whoever may `comment` or `edit` writes and resolves; whoever may `view`
reads (Access).

## Rules and scenarios

- **CMT-01** Given a board with no thread, when the comments open, then
  they say none is open and how to pin one.
- **CMT-02** Given a screen, when they click a place on it and write, then
  a thread is pinned there, its pin shown on the board for everyone.
- **CMT-03** Given a thread, when they answer, then the answer follows in
  it, and its participants who may still open the board are notified.
- **CMT-04** Given a thread and no agent ready on the board (CMT-17), when
  they choose "Hand to my agent", then it is handed to one of their own
  linked agents that reach this board, by their whole account or by its
  scope — chosen in a menu when they have several — which reads it at its next pass. An agent acts for its person alone: nobody hands
  a thread to someone else's agent, a guest included.
- **CMT-05** Given a person with no agent that reaches the board, then
  "Link an agent to do it" leads to the agents' settings.
- **CMT-06** Given the agent's pass, when it changes the screen and marks
  the thread handled, then the thread says so and the screen shows as
  changed; a person resolves it.
- **CMT-07** Given a person who may only look, then threads show without a
  reply field or "Resolve".
- **CMT-08** Given "Resolve", then the thread closes and its pin leaves the
  board; it stays readable among the resolved ones.

- **CMT-09** Given a handed thread, when the person who handed it, or one
  who may `edit`, chooses "Reopen", then it is no longer handed.
- **CMT-10** Given the link of the agent holding a thread withdrawn, then
  the thread is no longer handed and says so.
- **CMT-11** Given a thread's screen sent to the archives, then the thread
  goes with it and comes back with it; deleted for good, the thread is
  erased with it.
- **CMT-12** Given a guest whose share is withdrawn, then their threads stay
  on the board for the others, their name kept. They are told of no answer
  that follows, nor is a former member.
- **CMT-13** Given a thread pinned on a screen, then the element under its
  pin is found by laying the screen out, named in the thread ("Button ·
  Ask for a demo") and followed by its id in the file
  (`docs/decisions/0033-an-element-of-a-screen-is-named-by-an-id-written-in-its-file.md`),
  so an agent that writes the screen again keeps it. The pin waits on none of it.
- **CMT-14** Given that element gone from the file, then the thread stays,
  its pin where it was, and says what it was about and that it is gone.
- **CMT-15** Given a thread pinned before elements were found, then its
  element is looked for by the daily cleanup. Under a pin older than what its
  screen shows now, none is guessed: the thread keeps its place alone.
- **CMT-16** Given the prototype played (PRO-28), when who may comment presses
  its page, then the remark is pinned there as on the board: a share of the
  whole page, scrolled or not, about the element under it (CMT-13).
- **CMT-17** Given an agent of the person's ready on the board (BRD-75), then
  the thread has one act for it, "Let Claude Code do it": the remark is asked
  of it at once, with the screen, the element and what was said before, and
  the board says what it does (BRD-76). Hosted (HST-05), it is handed the
  thread too, answers there and says it is done. Its answer last, nothing
  more is offered until a person writes again.

## Refusals

- A thread on a screen the person cannot reach: never shown to them.

## Out of scope

- Comments on objects or on the page itself: a thread is on a screen.

## Open questions

None.
