# 0043. A person's own Claude Code runs on a machine of ours, in a folder and behind walls of their own

- Status: accepted
- Date: 2026-12-28

## Context

In the Mac app a person writes on their board and their own Claude Code draws
([0041](0041-a-page-asks-the-app-for-the-agents-of-the-machine.md)). A browser has only the connector.
The owner wants the same there, with the plan the person already pays for.

Anthropic's terms ([legal and compliance](https://code.claude.com/docs/en/legal-and-compliance), read
on 28 December 2026) refuse a product that sends requests through a person's plan, or that collects,
keeps or passes on their credentials. They allow one that hosts Claude Code itself, once its commercial
terms are agreed to: the program unmodified, none of its ways to sign in removed, each person signed in
with their own account on Anthropic's own page, and no name nor logo of theirs in the feature's.

## Decision

`apps/runner`, a service of its own on the private network, runs the published program.

- **The program holds the sign-in; we do not.** It is started in the person's folder, prints
  Anthropic's address, is handed the code once, and keeps what it is given in a file no code of ours
  names. Nothing it prints leaves the runner but that address, checked against Anthropic's hosts.
- **One version, its sum checked**, as the image is built and as the service starts.
- **Walls, not trust.** Each program sees the system's files and its person's folder (`bubblewrap`), and
  ends with the one that started it. The service tries the walls as it starts, and refuses to serve
  where they do not hold.
- **The runner keeps the conversations, in memory.** A page reloaded or an API redeployed cuts no turn;
  the runner restarted, the turn is said ended.
- **The pages see one contract.** `LocalAgentsBridge` is answered over HTTP in a browser, so the start
  and the board's field are those of the app. What both sides run is one package, `@app/agents`.
- **The link's token is computed, never kept**: our MAC of the link's id, handed over for each turn.
- **Every operation is a person's own.** The stream alone names an organization, as every stream does.

## Options considered

- **A relay that sends the person's requests to Anthropic with their token.** Lighter by far, and what
  the terms refuse.
- **The program run by the API.** One service fewer, and a person's program beside the database's
  password and everyone's sessions.
- **A container a person, or a turn.** Stronger walls, for an orchestrator to run and seconds to wait at
  each sentence. The runner's contract would not change: it remains the next step if the walls prove
  too thin.
- **One service, a folder and walls a person** (chosen).

## Consequences

- We hold on a disk what signs people in to Anthropic, in a file we do not read but could lose: the disk
  is encrypted, is in no backup, and goes with the person's unplugging or account.
- A turn is a program in memory: the number at once is set from a measure, and the others wait.
- A single runner holds everyone's folders and conversations. A second machine needs a person to be sent
  always to the same one, by their fingerprint.
- The terms are read again before each release that touches this, and the pinned version is moved by
  hand, its lines read again in the tests.
- Reading a page pasted leaves from the runner: the private network is shut to it, by its own check and
  by the machine's.
