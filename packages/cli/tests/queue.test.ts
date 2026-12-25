import { watch } from "node:fs";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { describe, test } from "node:test";
import { expect } from "expect";
import { type Entry, idempotencyKey, type Outcome, SendQueue } from "../src/queue.ts";
import { until } from "./helpers/until.ts";

const journal = async () => join(await mkdtemp(join(tmpdir(), "boardy-queue-")), "queue.json");

/** A sender that answers each path's planted outcomes in order, then `sent`. */
function sender(planted: Record<string, Outcome[]> = {}) {
  const calls: Entry[] = [];
  let inFlight = 0;
  let most = 0;
  const flying = new Set<string>();
  let twice = false;
  let gate: Promise<void> = Promise.resolve();
  return {
    calls,
    most: () => most,
    twice: () => twice,
    hold(until: Promise<void>) {
      gate = until;
    },
    send: async (entry: Entry): Promise<Outcome> => {
      calls.push(entry);
      if (flying.has(entry.path)) twice = true;
      flying.add(entry.path);
      inFlight += 1;
      most = Math.max(most, inFlight);
      await gate;
      await new Promise((resolve) => setTimeout(resolve, 1));
      inFlight -= 1;
      flying.delete(entry.path);
      return planted[entry.path]?.shift() ?? { kind: "sent" };
    },
  };
}

function waits() {
  const asked: number[] = [];
  return { asked, wait: async (ms: number) => void asked.push(ms) };
}

describe("the key of a version", () => {
  test("a resend of one version replays its key; A, B, A is three writes", async () => {
    expect(idempotencyKey("l", "a.html", 1, "s")).toBe(idempotencyKey("l", "a.html", 1, "s"));
    expect(idempotencyKey("l", "a.html", 1, "s")).toMatch(/^[0-9a-f]{64}$/);
    const s = sender();
    const queue = await SendQueue.open({ journal: await journal(), link: "l", send: s.send });
    for (const sha of ["A", "B", "A"]) {
      await queue.add("a.html", "screen", sha);
      await queue.idle();
    }
    expect(new Set(s.calls.map(({ key }) => key)).size).toBe(3);
    expect(s.calls.map(({ generation }) => generation)).toEqual([1, 2, 3]);
  });
});

describe("the queue", () => {
  test("the newest version of a path replaces the one still queued", async () => {
    const s = sender();
    let release = () => {};
    s.hold(new Promise((resolve) => (release = resolve)));
    const queue = await SendQueue.open({ journal: await journal(), link: "l", send: s.send });
    await queue.add("busy.html", "screen", "0");
    await queue.add("busy.html", "screen", "1");
    await queue.add("busy.html", "screen", "2");
    release();
    await queue.idle();
    expect(s.calls.map(({ sha256 }) => sha256)).toEqual(["0", "2"]);
  });

  test("a folder of many files queued at once is journaled whole, in a few writes", async () => {
    const s = sender();
    let release = () => {};
    s.hold(new Promise((resolve) => (release = resolve)));
    const path = await journal();
    const queue = await SendQueue.open({ journal: path, link: "l", send: s.send });
    let writes = 0;
    const watcher = watch(dirname(path), (_, name) => {
      if (name === basename(path)) writes += 1;
    });
    await Promise.all(
      Array.from({ length: 300 }, (_, index) => queue.add(`${index}.html`, "screen", "a")),
    );
    await until(() => writes > 0, "the journal's writes told");
    watcher.close();
    // Each write holds every entry: one a file cost the square of their number, in time and memory.
    expect(writes).toBeLessThan(10);
    expect(JSON.parse(await readFile(path, "utf8")).entries).toHaveLength(300);
    release();
    await queue.idle();
  });

  test("a send that fails in a way it does not know is told, never a queue silently stopped", async () => {
    const told: string[] = [];
    const queue = await SendQueue.open({
      journal: await journal(),
      link: "l",
      send: () => Promise.reject(new Error("no space left on the disk")),
      onFault: (error) => told.push(String(error)),
    });
    await queue.add("a.html", "screen", "a");
    await expect(queue.idle()).rejects.toThrow("no space left");
    expect(told).toEqual(["Error: no space left on the disk"]);
  });

  test("a queue stopped leaves its journal what waited", async () => {
    const s = sender();
    let release = () => {};
    s.hold(new Promise((resolve) => (release = resolve)));
    const path = await journal();
    const queue = await SendQueue.open({ journal: path, link: "l", send: s.send });
    const added = Promise.all(
      ["a.html", "b.html", "c.html"].map((one) => queue.add(one, "screen", "a")),
    );
    queue.stop(new Error("stopped"));
    await added;
    release();
    expect(
      JSON.parse(await readFile(path, "utf8")).entries.map((entry: Entry) => entry.path),
    ).toEqual(["a.html", "b.html", "c.html"]);
  });

  test("the sheet and parts go before screens, then the order of their first change", async () => {
    const s = sender();
    let release = () => {};
    s.hold(new Promise((resolve) => (release = resolve)));
    const queue = await SendQueue.open({
      journal: await journal(),
      link: "l",
      send: s.send,
      concurrency: 1,
    });
    await queue.add("first.html", "screen", "x");
    await queue.add("b.html", "screen", "x");
    await queue.add("a.html", "screen", "x");
    await queue.add("parts/nav.html", "part", "x");
    await queue.add("variables.css", "variables", "x");
    await queue.add("assets/logo.png", "asset", "x");
    await queue.add("b.html", "screen", "y");
    release();
    await queue.idle();
    expect(s.calls.map(({ path }) => path)).toEqual([
      "first.html",
      "variables.css",
      "parts/nav.html",
      "assets/logo.png",
      "b.html",
      "a.html",
    ]);
  });

  test("four sends at once, never two of one path", async () => {
    const s = sender();
    let release = () => {};
    s.hold(new Promise((resolve) => (release = resolve)));
    const queue = await SendQueue.open({ journal: await journal(), link: "l", send: s.send });
    for (let index = 0; index < 20; index += 1) {
      await queue.add(`s${index}.html`, "screen", "a");
      await queue.add(`s${index % 3}.html`, "screen", `b${index}`);
    }
    release();
    await queue.idle();
    expect(s.calls.length).toBeGreaterThan(20);
    expect(s.most()).toBe(4);
    expect(s.twice()).toBe(false);
  });

  test("a 429 pauses the whole queue for its Retry-After, then the same key is sent", async () => {
    const s = sender({ "a.html": [{ kind: "budget", seconds: 12 }] });
    const w = waits();
    const queue = await SendQueue.open({
      journal: await journal(),
      link: "l",
      send: s.send,
      wait: w.wait,
      concurrency: 1,
    });
    await queue.add("a.html", "screen", "x");
    await queue.add("b.html", "screen", "x");
    await queue.idle();
    expect(w.asked).toEqual([12_000]);
    expect(s.calls.map(({ path }) => path)).toEqual(["a.html", "a.html", "b.html"]);
    expect(s.calls[0]?.key).toBe(s.calls[1]?.key);
  });

  test("a fault or a 5xx retries the same key, 1 s doubling to 60 s", async () => {
    const retry: Outcome = { kind: "retry" };
    const s = sender({ "a.html": Array.from({ length: 8 }, () => retry) });
    const w = waits();
    const queue = await SendQueue.open({
      journal: await journal(),
      link: "l",
      send: s.send,
      wait: w.wait,
    });
    await queue.add("a.html", "screen", "x");
    await queue.idle();
    expect(w.asked).toEqual([1000, 2000, 4000, 8000, 16_000, 32_000, 60_000, 60_000]);
    expect(new Set(s.calls.map(({ key }) => key)).size).toBe(1);
  });

  test("a refusal is not retried, and is said; the next change is sent", async () => {
    const s = sender({ "big.html": [{ kind: "refused", reason: "Trop lourd" }] });
    const refused: string[] = [];
    const queue = await SendQueue.open({
      journal: await journal(),
      link: "l",
      send: s.send,
      onRefused: (entry, reason) => void refused.push(`${entry.path}: ${reason}`),
    });
    await queue.add("big.html", "screen", "x");
    await queue.idle();
    expect(refused).toEqual(["big.html: Trop lourd"]);
    expect(s.calls).toHaveLength(1);
    await queue.add("big.html", "screen", "y");
    await queue.idle();
    expect(s.calls).toHaveLength(2);
  });

  test("a 401 or 403 stops the queue with its error", async () => {
    const s = sender({ "a.html": [{ kind: "stop", error: new Error("Lien retiré") }] });
    const queue = await SendQueue.open({ journal: await journal(), link: "l", send: s.send });
    await queue.add("a.html", "screen", "x");
    await expect(queue.idle()).rejects.toThrow("Lien retiré");
  });

  test("a path dropped leaves the queue", async () => {
    const s = sender();
    let release = () => {};
    s.hold(new Promise((resolve) => (release = resolve)));
    const queue = await SendQueue.open({
      journal: await journal(),
      link: "l",
      send: s.send,
      concurrency: 1,
    });
    await queue.add("a.html", "screen", "x");
    await queue.add("b.html", "screen", "x");
    expect(queue.has("b.html")).toBe(true);
    await queue.drop("b.html");
    release();
    await queue.idle();
    expect(s.calls.map(({ path }) => path)).toEqual(["a.html"]);
  });

  test("killed mid-queue, the journal replays each version with its own key", async () => {
    const path = await journal();
    const first = sender();
    first.hold(new Promise(() => {}));
    const killed = await SendQueue.open({ journal: path, link: "l", send: first.send });
    await killed.add("a.html", "screen", "x");
    await killed.add("b.html", "screen", "y");
    await until(() => first.calls.length === 2, "both sends in flight");
    expect(JSON.parse(await readFile(path, "utf8")).entries).toHaveLength(2);
    const second = sender();
    const revived = await SendQueue.open({ journal: path, link: "l", send: second.send });
    await revived.idle();
    expect(second.calls.map(({ key }) => key).sort()).toEqual(
      first.calls.map(({ key }) => key).sort(),
    );
    await revived.add("a.html", "screen", "z");
    await revived.idle();
    expect(second.calls.at(-1)?.generation).toBe(2);
  });
});
