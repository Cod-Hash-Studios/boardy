---
status: building
prefix: HST
cells: {}
---

# A person's own agent, plugged in from the browser

## Intent

A person with a Claude plan writes on their board in a browser, and their own
Claude Code answers and draws, as it does in the Mac app, with nothing to
install. We run the program Anthropic publishes, unmodified, in a folder of
theirs; they sign in to it themselves, on Anthropic's page, and it is their
plan that is used.

It is off until a deployment sets `RUNNER_URL` and `RUNNER_TOKEN`
(`../../operations.md`, "The hosted agent"). Why it is built so:
[decision 0043](../../decisions/0043-a-person-s-own-claude-code-runs-on-a-machine-of-ours.md).

## Who may

Whoever is signed in, for themselves alone. A turn asks for the right to edit
its board. Neither an agent's link nor an operator acting as someone may use
or see any of it.

## Rules and scenarios

### Plugging in

- **HST-01** Given "Open Anthropic", when they press it, then Anthropic's own
  page opens in another tab, and a field waits here for the code it gives.
- **HST-02** Given an account other than a plan, then "API usage" and "SSO"
  open the page for it: every way the program's own sign-in offers stays open.
- **HST-03** Given a code pasted whole, then the agent is plugged in, with the
  plan it says it has. Given half of one, then it says so and still waits.
  Given one refused or older than ten minutes, then it says so and "Open
  Anthropic" begins again.
- **HST-04** Given the start in a browser, then their references lead to "Who
  draws it?", where the agent is plugged in, then to its questions, as in the
  app. Plugged in already, they lead to its questions at once. "Another agent"
  still leads to the connector, which names the app.

### Asking

- **HST-05** Given the agent plugged in, then the start and the board's field
  ask it as they ask the app's, briefs included. It draws with a link of the
  person's own in that organization, listed among their agents, able neither
  to delete nor to invite, and made again once withdrawn.
- **HST-06** Given a turn, then the right to edit the board is read as it is
  asked, and at each call the agent makes.
- **HST-07** Given a turn under way, then it goes on when the page is closed or
  reloaded, and is found again where it stands. What was said on each board is
  kept beside their folder, on the same disk, for six months after its last
  turn: a release or a night loses none of it. A turn past the number a
  machine draws at once waits, and says so. One lasts thirty minutes at most.

### Unplugging

- **HST-08** Given "Unplug" in Settings, Agents, once confirmed, then their
  turns stop, the program signs out, their folder and their conversations are
  deleted and the links it held are withdrawn.
- **HST-09** Given an account deleted, then its folder goes the same way.

## Refusals

- **HST-10** The code is in no row, log, error nor answer of ours, whatever the
  program or the runner does with it.
- **HST-11** Sign-ins, codes and turns are counted for each person.
- **HST-12** An operator acting as someone sees neither their plan nor their
  conversation.
- **HST-13** Without a runner nothing of it is served nor shown, and with
  nobody plugged in a board asks for no stream.
- **HST-14** Given an address the program prints that is not Anthropic's
  sign-in page, then none is shown.
- **HST-15** Given a turn, then its program sees its person's folder alone,
  has none of its own tools but the reading of the pages pasted, and reaches
  none that leads inside our network.

## Out of scope

- A ChatGPT plan: OpenAI keeps signing in with one to partners it chose.
- A person's own API key, or Bedrock's, Google's or Microsoft's: it would be
  handed to us. The Mac app takes a key; another agent links by the connector.
- The person's other tools (ASK-02): they are on their machine.
- Drawing with a person's plan for anyone else, or while they asked nothing.

## Open questions

- Whether Anthropic accepts that the code is pasted on a page of ours, which
  hands it to its program: asked before this is turned on
  (`../../operations.md`).
