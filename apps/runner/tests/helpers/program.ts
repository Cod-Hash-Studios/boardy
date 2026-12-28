import { chmodSync, existsSync, writeFileSync } from "node:fs";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { scratchDirectory } from "@app/testing/files";
import { createRunner, type RunnerOptions } from "../../src/app";

/**
 * A stand-in for Claude Code 2.1.358: what it prints, reads and exits with, as the real one did on
 * 28 December 2026 signed in to nothing. It repeats the code it is given on both outputs, which the
 * real one does not: whatever it says must go nowhere. Its words choose what a turn does.
 */
const programAt = (address: string) => `#!/bin/sh
signed="$CLAUDE_CONFIG_DIR/.credentials.json"
case "$1 $2" in
  "auth status")
    if [ -f "$signed" ]; then echo '{"loggedIn":true,"subscriptionType":"max","email":"ana@example.test"}'
    else echo '{"loggedIn":false,"authMethod":"none"}'; exit 1; fi
    exit 0 ;;
  "auth logout") mv "$signed" "$signed.out"; exit 0 ;;
  "auth login")
    echo "$3" > "$HOME/way"
    echo "Opening browser to sign in…"
    echo "If the browser didn't open, visit:"
    echo "${address}$(date +%s%N)$$"
    printf 'Paste code here if prompted > '
    while read -r code; do
      echo "got $code"; echo "got $code" >&2
      case "$code" in
        good#*) echo '{"token":"of-the-person"}' > "$signed"; exit 0 ;;
        *#*) echo "Couldn't log in: That code wasn't accepted." >&2; exit 1 ;;
        *) echo "That doesn't look like the full code. Copy all of it, including the # in the middle." >&2 ;;
      esac
    done
    exit 1 ;;
esac
cat > "$HOME/words"
printf '%s\\n' "$@" > "$HOME/arguments"
env > "$HOME/environment"
echo '{"type":"system","subtype":"init","session_id":"s-1","tools":["mcp__boardy__write"],"mcp_servers":[{"name":"boardy","status":"connected"}]}'
said() { echo "{\\"type\\":\\"assistant\\",\\"message\\":{\\"content\\":[{\\"type\\":\\"text\\",\\"text\\":\\"$1\\"}]}}"; }
if grep -q "keep going" "$HOME/words"; then
  sleep 300 &
  echo "$!" > "$HOME/child"
  said "Going."
  wait
fi
for other in $(sed -n 's/^read //p' "$HOME/words"); do
  if cat "$other" > /dev/null 2>&1; then said "opened $other"; else said "shut"; fi
done
said "It is there."
echo '{"type":"result","is_error":false}'
`;

/**
 * The build server's suites run where nothing may be walled: a stand-in starts the program without
 * (`scripts/ci/tests.Dockerfile`). What the walls hold is tried on a Mac and in the open repository's
 * CI, and by the service itself, which does not start where they do not hold.
 */
export const HAS_NO_WALLS = existsSync("/usr/local/bin/bwrap");

export const TOKEN = "runner-token-of-the-tests-0123456789abcdef";
export const ANA = "a".repeat(64);
export const BEN = "b".repeat(64);
export const BOARD = "0b0e8c1e-6d0a-4a57-9f0f-3a3b6f1f0c11";
export const SECRET = `cb_${"s".repeat(43)}`;
export const turn = (words: string, over: object = {}) => ({
  organizationId: "org-1",
  boardId: BOARD,
  words,
  links: [],
  connector: "https://boardy.test/api/mcp",
  secret: SECRET,
  ...over,
});

/** A runner over a folder of its own, asked as the API asks it. */
export async function runner({
  address = "https://claude.ai/oauth/authorize?z-",
  ...over
}: Partial<RunnerOptions> & { address?: string } = {}) {
  const dir = await scratchDirectory("runner");
  const program = join(dir.path, "claude");
  writeFileSync(program, programAt(address));
  chmodSync(program, 0o755);
  const data = join(dir.path, "data");
  await mkdir(data);
  const made = createRunner({ token: TOKEN, data, program, turnsAtOnce: 2, ...over });
  const ask = async (method: string, path: string, body?: unknown, token = TOKEN) =>
    made.app.request(path, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const of = (person: string, file: string) =>
    readFile(join(data, "people", person, file), "utf8").catch(() => null);
  const plug = async (person: string) => {
    await ask("POST", `/people/${person}/sign-in`, { way: "plan" });
    await ask("POST", `/people/${person}/sign-in/code`, { code: "good#code" });
  };
  /** Every event of a board's run until its end. */
  const follow = async (person: string, board = BOARD) => {
    const answer = await ask("GET", `/people/${person}/boards/${board}/run`);
    const lines = (await answer.text()).trim().split("\n");
    return lines.map((line) => JSON.parse(line));
  };
  /** The run as it stands: the first thing its stream says. */
  const now = async (person: string, board = BOARD) => {
    const answer = await ask("GET", `/people/${person}/boards/${board}/run`);
    const reader = answer.body?.getReader();
    const first = await reader?.read();
    await reader?.cancel();
    return JSON.parse(new TextDecoder().decode(first?.value).split("\n")[0] ?? "null").run;
  };
  return {
    ...made,
    dir: dir.path,
    data,
    ask,
    of,
    plug,
    follow,
    now,
    people: () => readdir(join(data, "people")).catch((): string[] => []),
    [Symbol.asyncDispose]: async () => {
      await made.stop();
      await dir[Symbol.asyncDispose]();
    },
  };
}

export const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
