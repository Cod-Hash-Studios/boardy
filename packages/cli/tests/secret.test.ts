import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { describe, test } from "node:test";
import { expect } from "expect";
import { run } from "../src/main.ts";
import { askSecret, configDir, linkKeyOf, originOf, SecretStore } from "../src/secret.ts";
import { SECRET } from "./helpers/fake-api.ts";

const ORIGIN = "https://a.example";
const NO_TERMINAL = "No terminal to paste the link's secret in";

function terminal(tty: boolean) {
  const input = Object.assign(new PassThrough(), {
    isTTY: tty,
    raw: false,
    setRawMode(on: boolean) {
      input.raw = on;
      return input;
    },
  });
  const output = new PassThrough();
  let shown = "";
  output.on("data", (chunk: Buffer) => {
    shown += chunk.toString("utf8");
  });
  return { input, output, shown: () => shown };
}

describe("the secret's way in", () => {
  test("BOARDY_LIEN stands in for the prompt and leaves the environment once read", async () => {
    const env: NodeJS.ProcessEnv = { BOARDY_LIEN: SECRET };
    expect(await askSecret(env, terminal(false), ORIGIN)).toBe(SECRET);
    expect("BOARDY_LIEN" in env).toBe(false);
  });

  test("with no terminal and no variable, it refuses with its sentence", async () => {
    await expect(askSecret({}, terminal(false), ORIGIN)).rejects.toThrow(NO_TERMINAL);
  });

  test("typed at a hidden prompt, the secret is never echoed", async () => {
    const tty = terminal(true);
    const asked = askSecret({}, tty, ORIGIN);
    tty.input.write(`${SECRET}\r`);
    expect(await asked).toBe(SECRET);
    // Said to whom it goes, before it is pasted.
    expect(tty.shown()).toContain(ORIGIN);
    expect(tty.shown()).not.toContain("cb_");
    expect(tty.input.raw).toBe(false);
  });

  test("a secret of another form is refused", async () => {
    await expect(askSecret({ BOARDY_LIEN: "cb_court" }, terminal(false), ORIGIN)).rejects.toThrow(
      "cb_ followed by 43 characters",
    );
  });

  test("a secret passed as an argument is refused before anything runs", async () => {
    const lines: string[] = [];
    const code = await run(["relier", SECRET], {}, terminal(false), (line) => lines.push(line));
    expect(code).toBe(2);
    expect(lines.join("\n")).toContain("never passed as an argument");
    expect(lines.join("\n")).not.toContain(SECRET);
  });
});

describe("the API's origin", () => {
  test("https is taken, its path dropped; http only on localhost", () => {
    expect(originOf("https://app.example.com/boards/x")).toBe("https://app.example.com");
    expect(originOf("http://localhost:3000")).toBe("http://localhost:3000");
    expect(originOf("http://127.0.0.1:3000")).toBe("http://127.0.0.1:3000");
    expect(() => originOf("http://app.example.com")).toThrow("https");
    expect(() => originOf("ftp://app.example.com")).toThrow("https");
  });
});

describe("where the secret is kept", () => {
  test("under XDG_CONFIG_HOME, else ~/.config, else %APPDATA% on Windows", () => {
    expect(configDir({ XDG_CONFIG_HOME: "/x" }, "darwin", "/home/a")).toBe("/x/boardy");
    expect(configDir({}, "linux", "/home/a")).toBe("/home/a/.config/boardy");
    expect(configDir({ APPDATA: "C:\\A" }, "win32", "C:\\home")).toBe(join("C:\\A", "boardy"));
  });

  test("its file is 0600 in a folder 0700, keyed by origin and link, and forgotten on demand", async () => {
    const dir = join(await mkdtemp(join(tmpdir(), "boardy-")), "boardy");
    const store = new SecretStore(dir);
    const link = await store.keep("https://a.example", SECRET);
    expect(link).toBe(linkKeyOf(SECRET));
    expect(link).not.toContain(SECRET.slice(3));
    expect((await stat(dir)).mode & 0o777).toBe(0o700);
    expect((await stat(store.file)).mode & 0o777).toBe(0o600);
    expect(JSON.parse(await readFile(store.file, "utf8"))).toEqual({
      "https://a.example": { [link]: SECRET },
    });
    expect(await store.read("https://a.example", link)).toBe(SECRET);
    expect(await store.only("https://a.example")).toEqual({ link, secret: SECRET });
    expect(await store.read("https://b.example", link)).toBeNull();
    await store.forget("https://a.example", link);
    expect(await store.read("https://a.example", link)).toBeNull();
    expect((await stat(store.file)).mode & 0o777).toBe(0o600);
  });
});
