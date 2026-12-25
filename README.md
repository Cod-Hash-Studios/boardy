<p align="center">
  <a href="https://board.codhash.com"><img src=".github/assets/banner.webp" width="100%" alt="Boardy. Your agents design, you decide. The open source board where every screen is a real web page: phone and desktop screens laid out on a board, with the cursors of Claude Code, Codex and Lea."></a>
</p>

<p align="center">
  <a href="https://github.com/Cod-Hash-Studios/boardy/actions/workflows/ci.yml"><img src="https://github.com/Cod-Hash-Studios/boardy/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-5b3df5" alt="License: AGPL-3.0"></a>
  <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/PRs-welcome-5b3df5" alt="PRs welcome"></a>
  <a href="https://github.com/Cod-Hash-Studios/boardy-app/releases/latest"><img src="https://img.shields.io/badge/Mac_app-download-111111" alt="Download the Mac app"></a>
</p>

<p align="center">
  <a href="https://board.codhash.com"><b>Try it online</b></a> ·
  <a href="#run-it"><b>Run it yourself</b></a> ·
  <a href="#connect-your-agent"><b>Connect your agent</b></a> ·
  <a href="docs/README.md"><b>Docs</b></a>
</p>

**Your agent can already design. It just has nowhere to put it.** In a chat, one
screen pushes the last one away. In a design tool, it draws layers someone will
have to rebuild. Boardy gives it a board: every screen is a real HTML page, next
to all the others, for your whole team to arrange, fix, compare and click
through. Then your code starts from it.

<p align="center">
  <img src=".github/assets/board.webp" width="100%" alt="A Boardy board in dark mode: a court booking app, a music player, a running app, a furniture shop, three landing pages and a finance dashboard, arranged by sections.">
</p>

## From a sentence to a shipped screen

<p align="center">
  <img src=".github/assets/loop.webp" width="100%" alt="The loop: you ask in your own agent, it draws one HTML file per screen, you decide by comparing, mixing and fixing by hand, it ships as a link then as code, and the agent picks up from your version.">
</p>

### 1. You ask, in the agent you already pay for

Claude Code, Codex, ChatGPT, Cursor, Gemini, or anything else that speaks MCP.
Boardy resells no credits and calls no model to draw your screens. Your agent
reads the board and its design rules, writes, looks at what it drew, and corrects
what is off.

<p align="center">
  <img src=".github/assets/ask.webp" width="100%" alt="A request for the product page of a chair, the calls the agent makes (context, guide, write, look, propose), and the three takes that land on the board.">
</p>

### 2. It writes a page, not a picture of one

One screen, one HTML file. What several screens share is a part. Colours, type
and spacing live in `variables.css`. There is nothing to rebuild later: the page
you approve is the page your code starts from.

<p align="center">
  <img src=".github/assets/file.webp" width="100%" alt="The HTML of a screen on the left, tied to what it draws on the right: the shared navigation, the title and the button.">
</p>

### 3. You compare, and keep the right one

"Show me two other takes" gives you two other takes, side by side with the
current one. Lay them over each other, see what differs, mix them. Not sure? Let
your client choose, from a link. The ones you turn down change nothing.

<p align="center">
  <img src=".github/assets/compare.webp" width="100%" alt="Three takes on the same product page, side by side: the current one, The big name and Close up, each with a Keep button.">
</p>

### 4. You fix the last 10% by hand

Click a text, a colour, a space, and change it. You are editing the page itself,
so your agent picks up from your version instead of starting over. Every pass is a
version: if one goes wrong, go back to the one before.

<p align="center">
  <img src=".github/assets/edit.webp" width="100%" alt="A button selected on a screen, with the layers on the left and its text, font, colours, spacing and corners on the right.">
</p>

### 5. Your client clicks through it

A link from one screen to another is a real link, so a flow is a prototype the
moment it exists. Send it. They open it on their phone and use it like the real
app, with no account. Cut the link whenever you want.

<p align="center">
  <img src=".github/assets/play.webp" width="100%" alt="Four screens of a court booking app, each tap leading to the next: pick a court, a time, the players, booked.">
</p>

### 6. Your code follows

React, HTML or tokens, screen by screen. Mark what you have built as delivered:
from then on Boardy shows only what changed since.

<p align="center">
  <img src=".github/assets/code.webp" width="100%" alt="The code view: the screens of the page, the chosen one, and its React code with the components it uses.">
</p>

## Connect your agent

Boardy is an MCP server. In Claude Code:

```bash
claude mcp add --transport http boardy https://board.codhash.com/api/mcp
```

Then `/mcp` to sign in, and ask for a screen. Anywhere else, add the same address
as a connector. On your own server, it is your domain followed by `/api/mcp`.

An agent deletes nothing for good: what it removes goes to the archives, and a
person brings it back.

## An engine that keeps up

Hundreds of live web pages on one canvas would melt a browser. So Boardy does not
put them there. Each page is drawn to a picture, cut into tiles, and laid on the
GPU by an engine of its own, [`packages/canvas`](packages/canvas).

<p align="center">
  <img src=".github/assets/engine.webp" width="100%" alt="How a file becomes a screen on the board: a file, a page of its own, a picture, tiles, then the board drawn on the GPU. 120 frames a second with 460 screens, no frame lost on the first zoom out over 500 screens, 224 MB of GPU memory for pictures at most.">
</p>

Measured on an Apple M2 Pro.
[Why it is built this way](docs/decisions/0037-the-board-is-drawn-on-the-gpu-by-an-engine-of-its-own.md).

## Next to the others

| | Boardy | Figma | Paper | Penpot |
|---|---|---|---|---|
| **What your agent delivers** | A real web page per screen | Layers | HTML, on a canvas | Layers, in SVG and CSS |
| **The board's engine** | WebGPU | WebGPU | HTML and CSS | WebGL |
| **Reads by your agent, on the free plan** | No quota | 20 a month | 100 a week | No quota |
| **The tool's own code** | Open source | Closed | Closed | Open source |

<sub>Checked on each tool's site on 25 December 2026. Something moved? Open an issue and we will fix it. Figma, Paper and Penpot are trademarks of their owners.</sub>

## Run it

You need [Bun](https://bun.sh), Node.js 24 and Docker, for PostgreSQL and an
object store.

```bash
git clone https://github.com/Cod-Hash-Studios/boardy && cd boardy
bun install
cp .env.example .env                     # then set BETTER_AUTH_SECRET: openssl rand -base64 64
docker compose up -d --wait              # PostgreSQL and an object store
docker compose run --rm storage-bucket   # once: the store's bucket
bun run db:migrate
bun dev                                  # the web app, the API and the worker
```

Open <http://localhost:3000>. Sign-in codes are printed in the API's log until you
set `RESEND_API_KEY`. To walk into boards that are already full:

```bash
bun run preview --fresh --seed
```

To put it on your own servers, follow [`docs/self-hosting.md`](docs/self-hosting.md).

## What is where

| Folder | Holds |
|---|---|
| [`apps/web`](apps/web) | The app, in Next.js: the board, its panels, the settings |
| [`apps/api`](apps/api) | Every rule and every row, in Hono on Bun: the HTTP API, the MCP server, the worker that draws the screens |
| [`apps/desktop`](apps/desktop) | The Mac and Windows app |
| [`packages/canvas`](packages/canvas) | The board's engine, on PixiJS |
| [`packages/cli`](packages/cli) | The `boardy` command, which ties a folder of your repository to a board |
| [`packages/data`](packages/data), [`packages/types`](packages/types), [`packages/utils`](packages/utils) | What the apps share: reads and writes, contracts, pure functions |

[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) shows how it fits together, and
[`docs/decisions`](docs/decisions/README.md) why.

## Security

A screen is a page someone's agent wrote, scripts included, so it never runs next
to your session: it lives on a host of its own, and the browser that draws it is
sandboxed. Found a hole? Tell us in private, as [`SECURITY.md`](SECURITY.md) says.

## Contribute

Bugs, ideas and pull requests are welcome. [`CONTRIBUTING.md`](CONTRIBUTING.md)
gets you from a clone to a merged change. If Boardy saves you an afternoon, a star
helps the next person find it.

## License

[AGPL-3.0](LICENSE). Use it, change it, host it, sell what you design with it. If
you run a modified Boardy for others, share your changes the same way. What you
draw on a board is yours. The Boardy name and logo are not part of the license: a
modified version goes by a name of its own. Need other terms? Write to us from
[codhash.com](https://codhash.com).

<sub>Made by [Cod'Hash](https://codhash.com), a design and development studio that mocks up its own products on it.</sub>
