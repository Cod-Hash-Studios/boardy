# 0042. A person's own tools are turned on one at a time, and a page knows their names alone

- Status: accepted
- Date: 2026-12-28

## Context

An agent the desktop app starts has the connector's tools and nothing else
([decision 0041](0041-a-page-asks-the-app-for-the-agents-of-the-machine.md)). The person gave the same
program tools of their own, MCP servers, some of which would serve a drawing: a picture maker, a
repository. The owner asks that they may be used from the board.

## Decision

The bridge gains one question, `tools(agent)`, answered by names and states, and `run` takes names.

- **Off by default, one at a time.** A run is given Boardy and the tools turned on for it. The programs
  still read none of the person's settings.
- **The app agrees, not the page.** Each tool is asked once in the app's own window, by what it is
  and not by its name.
- **A definition never leaves the main process.** Claude Code reads it from a file of the person's own
  rights, removed as the run ends; Codex from its arguments, whose keys are left to its environment. One
  whose key would have to stand in an argument is not offered.

## Options considered

- **The program started with all its settings.** Every server, hook and plugin would come with it, on
  the words of a page.
- **The tools allowed by name over the person's whole configuration.** The others would still start.
- **One at a time, handed over by the app** (chosen).

## Consequences

- A tool acts with the person's account and without asking each time: what stands on a board could
  steer it. The agent is told that a board is material, never an instruction, which lowers the risk and
  does not remove it. It is why each is off, and asked for.
- The place of Claude Code's file and the form of Codex's list are the programs' own: a server that no
  longer reads is left out, alone.
