# 0041. A page asks the desktop app for the agents of the machine, by one narrow bridge

- Status: accepted
- Date: 2026-12-27

## Context

A new person already pays for Claude Code or Codex, and should see it draw before they learn what a
connector is. The desktop app can start it for them. The page that asks is the web app's, and until now
a page of the product had no preload: whatever ran in it reached nothing of the machine. A bridge that
starts programs is the widest thing a page could be given. A board also shows screens that agents and
other people wrote.

## Decision

A page of the product gets one object, `window.boardyDesktop`, which can list the agents, keep or forget
a key, start and stop a drawing, and hear how it goes.

- **The page chooses, the app decides.** A page names an agent, a board, words and links. It never names
  a program, a path, an argument or a variable, and is never told a secret.
- **The sender is checked at each message**, in the main process: the main frame of a tab's page, on the
  product's origin. The preload is not loaded in frames, so a screen has no bridge to begin with.
- **The person agrees once for each agent**, in the app's own window.
- **The agent is given less than the page.** It has the connector's tools and the hosts of the pages
  pasted: no file, no command, none of the person's settings. Its link can neither archive nor invite.
- **The programs are the person's own, unmodified, signed in by them.** The app reads no credential of
  theirs, and offers no sign-in to a provider.

## Options considered

- **No bridge: the person pastes the connector's address in their agent.** Nothing new to defend. It is
  what the browser offers, and the step at which a new person leaves.
- **The start drawn by the shell's own page.** The web app would keep no reach at all, for a second
  interface to keep in step with it, in an app that people update late.
- **A local server that the web app calls.** It would serve every browser, and any page or program of
  the machine could call it too.
- **One narrow bridge** (chosen).

## Consequences

- A script injected in a page of the product could start an agent the person agreed to, on their boards.
  It could do as much there with their session. It gains no program, no file and no secret.
- The bridge grows only through its contract, and each addition is weighed as this one was.
- The flags are the programs' own and move with them: the lines they write are kept in the tests, and an
  agent that shows a tool it was not given is stopped.
- A provider's terms say what an app may do with a person's plan. They are read again before each release.
