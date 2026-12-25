# Security

## Report a flaw

Use **[Report a vulnerability](https://github.com/Cod-Hash-Studios/boardy/security/advisories/new)**,
which only the maintainers read: what you found, how to see it again, and
what it gives. Never in a public issue: it is told once it is fixed.

Try it on boards of your own, on a local copy where you can. Do not read,
change or delete what belongs to others, do not slow the service down, and stop
as soon as you hold a proof.

## What is supported

The version online at board.codhash.com, the `main` branch, and the last
version of the desktop app.

## What a flaw is here

- Reading, changing or guessing the existence of anything of an organization
  one is not in, or of a board one was not given.
- A screen that leaves its frame: it is untrusted code, run in a sandbox at an
  origin of its own.
- An agent's link doing more than was opened to it.
- A client's link, a public link or a published prototype's showing more than
  its proposals, its board or its own screens. An image of the project is served
  beside a board's screens to who already knows its exact name, and no list of
  names is given: that is known, not a flaw.
- Signing in as another, or keeping a session that was ended.

What a screen's own script does inside its frame is none: a screen is a page
its author wrote.
