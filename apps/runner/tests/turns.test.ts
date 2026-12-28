import { describe, expect, it } from "bun:test";
import { writeFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { until } from "@app/testing/wait";
import { createRunner } from "../src/app";
import { isPinned } from "../src/pinned";
import {
  ANA,
  BEN,
  BOARD,
  HAS_NO_WALLS,
  isAlive,
  runner,
  SECRET,
  TOKEN,
  turn,
} from "./helpers/program";

const OTHER = "0b0e8c1e-6d0a-4a57-9f0f-3a3b6f1f0c12";
const boards = (person: string, board = BOARD) => `/people/${person}/boards/${board}/run`;

describe("a turn", () => {
  it("draws with the person's own sign-in, and says each moment", async () => {
    await using at = await runner();
    await at.plug(ANA);
    const asked = await at.ask("POST", boards(ANA), turn("A page for my bakery"));
    expect(await asked.json()).toEqual({ ok: true });
    const events = await at.follow(ANA);
    expect(events.at(-1).run).toMatchObject({
      boardId: BOARD,
      agent: "claude-code",
      running: false,
      moments: [
        { kind: "asked", words: "A page for my bakery" },
        { kind: "said", text: "It is there." },
        { kind: "ended", fault: null },
      ],
    });
    expect(await at.of(ANA, "words")).toStartWith("A page for my bakery\n\n---\n");
  });

  it("has none of the program's own tools, and neither a secret in its arguments nor one of ours", async () => {
    await using at = await runner();
    await at.plug(ANA);
    await at.ask("POST", boards(ANA), turn("Draw"));
    await at.follow(ANA);
    const list = (await at.of(ANA, "arguments"))?.split("\n") ?? [];
    expect(list[list.indexOf("--tools") + 1]).toBe("");
    expect(list).toContain("--strict-mcp-config");
    expect(list.join("\n")).not.toContain(SECRET);
    expect(list.join("\n")).not.toContain("Draw");
    const environment = (await at.of(ANA, "environment")) ?? "";
    expect(environment).toContain(`BOARDY_LINK=${SECRET}`);
    const names = environment
      .trim()
      .split("\n")
      .map((line) => line.split("=")[0] ?? "");
    expect(names.filter((name) => /TOKEN|KEY|RUNNER|DATABASE|_URL/.test(name))).toEqual([
      "MAX_MCP_OUTPUT_TOKENS",
    ]);
  });

  it("opens the pages pasted on the public internet alone", async () => {
    await using at = await runner({
      resolve: async (host) => (host === "inside.example.com" ? ["10.0.0.7"] : ["93.184.215.14"]),
    });
    await at.plug(ANA);
    const links = [
      "https://example.com/pricing",
      "https://inside.example.com/",
      "https://169.254.169.254/latest",
      "https://localhost/",
      "https://[::1]/",
      "https://example.org:8443/",
    ];
    await at.ask("POST", boards(ANA), turn("Draw", { links }));
    await at.follow(ANA);
    expect(((await at.of(ANA, "arguments")) ?? "").match(/WebFetch\(.*\)/g)).toEqual([
      "WebFetch(domain:example.com)",
    ]);
    const words = await at.of(ANA, "words");
    expect(words).toContain("https://example.com/pricing");
    expect(words).not.toMatch(/inside|169\.254|localhost|::1|8443/);
  });

  it("does not start for who is signed out", async () => {
    await using at = await runner();
    const answer = await at.ask("POST", boards(ANA), turn("Draw"));
    expect(await answer.json()).toEqual({ ok: false, fault: "signed-out" });
    expect(await at.follow(ANA)).toEqual([{ type: "run", run: null }]);
    expect(await at.people()).toEqual([]);
  });

  it.skipIf(HAS_NO_WALLS)(
    "reads neither another person's folder nor the runner's own",
    async () => {
      await using at = await runner();
      await at.plug(ANA);
      await at.plug(BEN);
      writeFileSync(join(at.data, "own"), "the runner's");
      const people = join(at.data, "people");
      const theirs = [
        join(people, BEN, "way"),
        join(people, BEN, "claude/.credentials.json"),
        join(at.data, "own"),
      ];
      // Its own first: what is shut below is not a program that reads nothing.
      const words = [join(people, ANA, "way"), ...theirs].map((path) => `read ${path}`).join("\n");
      await at.ask("POST", boards(ANA), turn(words));
      const { moments } = (await at.follow(ANA)).at(-1).run;
      expect(moments.flatMap((one: { text?: string }) => one.text ?? [])).toEqual([
        `opened ${join(people, ANA, "way")}`,
        "shut",
        "shut",
        "shut",
        "It is there.",
      ]);
    },
  );

  it("is its person's alone: another sees no run on the same board, and stops none", async () => {
    await using at = await runner();
    await at.plug(ANA);
    await at.ask("POST", boards(ANA), turn("keep going"));
    await until("the turn to run", async () => (await at.of(ANA, "child")) !== null);
    expect(await at.now(BEN)).toBeNull();
    expect((await at.ask("DELETE", boards(BEN))).status).toBe(204);
    expect(await at.now(ANA)).toMatchObject({ running: true });
  });

  it("stopped, leaves no process", async () => {
    await using at = await runner();
    await at.plug(ANA);
    await at.ask("POST", boards(ANA), turn("keep going"));
    await until("the turn to run", async () => (await at.now(ANA))?.moments.length > 1);
    const child = Number(await at.of(ANA, "child"));
    expect((await at.ask("DELETE", boards(ANA))).status).toBe(204);
    expect((await at.now(ANA)).moments.at(-1)).toEqual({ kind: "ended", fault: "stopped" });
    await until("no process left", () => at.processes() === 0);
    // Under Linux it counts from 1, in a space of its own that ends with its first process.
    if (process.platform === "darwin") await until("the child to end", () => !isAlive(child));
  });

  it("past its time, ends", async () => {
    await using at = await runner({ turnMs: 400 });
    await at.plug(ANA);
    await at.ask("POST", boards(ANA), turn("keep going"));
    expect((await at.follow(ANA)).at(-1).run.moments.at(-1)).toEqual({
      kind: "ended",
      fault: "unknown",
    });
    await until("no process left", () => at.processes() === 0);
  });

  it("one too many waits, says so, and starts when a place is free", async () => {
    await using at = await runner({ turnsAtOnce: 1 });
    await at.plug(ANA);
    await at.plug(BEN);
    await at.ask("POST", boards(ANA), turn("keep going"));
    await until("the turn to run", () => at.processes() === 1);
    await at.ask("POST", boards(BEN), turn("Draw"));
    expect(await at.now(BEN)).toMatchObject({ running: true, waiting: true });
    expect(await at.of(BEN, "words")).toBeNull();
    await at.ask("DELETE", boards(ANA));
    const last = (await at.follow(BEN)).at(-1).run;
    expect(last.moments.at(-1)).toEqual({ kind: "ended", fault: null });
    expect(last.waiting).toBeUndefined();
  });

  it("one person holds so many at once, and no more", async () => {
    await using at = await runner({ turnsEach: 1 });
    await at.plug(ANA);
    await at.ask("POST", boards(ANA), turn("keep going"));
    // The board's own answer comes first.
    const same = await at.ask("POST", boards(ANA), turn("Draw"));
    expect(await same.json()).toEqual({ ok: false, fault: "busy" });
    const other = await at.ask("POST", boards(ANA, OTHER), turn("Draw", { boardId: OTHER }));
    expect(other.status).toBe(429);
  });

  it("is found again by the process that comes after, and goes on in the same session", async () => {
    await using at = await runner();
    await at.plug(ANA);
    await at.ask("POST", boards(ANA), turn("A page for my bakery"));
    await at.follow(ANA);
    await at.stop();
    const after = createRunner({
      token: TOKEN,
      data: at.data,
      program: join(at.dir, "claude"),
      turnsAtOnce: 1,
    });
    const headers = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };
    const said = async (person: string) => {
      const answer = await after.app.request(boards(person), { headers });
      return JSON.parse((await answer.text()).trim().split("\n").at(-1) ?? "null").run;
    };
    expect((await said(ANA)).moments[0]).toEqual({ kind: "asked", words: "A page for my bakery" });
    expect(await said(BEN)).toBeNull();
    const body = JSON.stringify(turn("Warmer"));
    await after.app.request(boards(ANA), { method: "POST", headers, body });
    const asked = (await said(ANA)).moments.filter((one: { kind: string }) => one.kind === "asked");
    expect(asked).toHaveLength(2);
    const list = (await at.of(ANA, "arguments"))?.split("\n") ?? [];
    expect(list[list.indexOf("--resume") + 1]).toBe("s-1");
    await after.stop();
  });

  it("unplugged while it draws, the turn ends and nothing is left", async () => {
    await using at = await runner();
    await at.plug(ANA);
    await at.ask("POST", boards(ANA), turn("keep going"));
    await until("the turn to run", () => at.processes() === 1);
    expect((await at.ask("DELETE", `/people/${ANA}`)).status).toBe(204);
    expect(at.processes()).toBe(0);
    expect(await at.people()).toEqual([]);
    expect(await readdir(join(at.data, "held"))).toEqual([]);
    expect(await at.now(ANA)).toBeNull();
  });
});

it("a program that is not the one pinned is told apart", async () => {
  await using at = await runner();
  const file = join(at.dir, "claude");
  const sum = new Bun.CryptoHasher("sha256").update(await Bun.file(file).bytes()).digest("hex");
  expect(await isPinned(file, sum)).toBe(true);
  writeFileSync(file, "#!/bin/sh\necho changed\n");
  expect(await isPinned(file, sum)).toBe(false);
  expect(await isPinned(join(at.dir, "none"), sum)).toBe(false);
  expect(await isPinned(file, undefined)).toBe(false);
});

it.skipIf(HAS_NO_WALLS)("the walls between two people hold on this machine", async () => {
  await using at = await runner();
  expect(await at.isWalled()).toBe(true);
});
