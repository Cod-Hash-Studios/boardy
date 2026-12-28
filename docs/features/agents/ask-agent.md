---
status: building
prefix: ASK
cells: {}
---

# What goes with a sentence to the agent of this machine

## Intent

A person who asks their own agent on the board (BRD-75, `../boards/board.md`)
points at what they mean, and lets it use the tools they already gave it, each
when they need it, with no account nor key to make here.

## Who may

Who has the field: the desktop app, an agent ready on the machine, and the
right to arrange the board.

## Rules and scenarios

- **ASK-01** Given the field, then its plus opens a panel that adds to the
  sentence: a reference of the library, which opens beside the board and also
  puts there what is chosen; an image of the disk, which goes on the board
  with the references (LIB-13), where the agent looks first; an address typed or pasted, over https alone.
  What was added shows small beside the agent's mark, a press takes it out, and
  it leaves with the sentence. Eight go with one at most.
- **ASK-02** Given the panel, then "Your tools" lists the MCP servers declared
  in the chosen program on this machine, by their names. One it is not signed
  in to says so and cannot be turned on; one that does not answer, Boardy
  itself, and one that cannot be handed over alone are left out. None that runs
  on the machine is started to make the list.
- **ASK-03** Given a tool, then it is off until the person turns it on; the run
  is given Boardy and those that are on, no other. The app asks once for each,
  in a window of its own, and again if what stands behind the name changed.
- **ASK-04** Given the list or a run, then a page is told a tool's name and its
  state, never its address, its command, its variables nor its keys, and no
  program's arguments show a key.
- **ASK-05** Given a tool being used, then the line over the field names it.

## Out of scope

- An image of the person's used by a screen as it is: a file of the project is
  written by an agent alone, and the agent sees theirs on the board.
- The images Codex makes. Its tool leaves a file on the machine, which `codex
  exec --json` does not name among what it reports
  (learn.chatgpt.com/docs/non-interactive-mode, "Make output
  machine-readable"), and an agent here has neither a file nor a command to
  send it with. Nothing offers it until the program hands the picture over.
- The connectors of a claude.ai account and the servers of plugins: they
  belong to neither the program's own file nor a name both programs take.
- Any sign-in to a tool from Boardy, a voice, a key of the person's own used
  with tools: a provider's servers reach none of the machine's.

## Open questions

None.
