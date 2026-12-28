import { describe, expect, it, spyOn } from "bun:test";
import { join } from "node:path";
import { filesIn } from "@app/testing/files";
import { until } from "@app/testing/wait";
import { ANA, BEN, runner, TOKEN } from "./helpers/program";

const CODE = "wrong#a-code-nobody-may-find";

describe("who may ask the runner", () => {
  it("the API's token alone, on every door but the probe", async () => {
    await using at = await runner();
    expect((await at.app.request("/health")).status).toBe(200);
    for (const [method, path] of [
      ["GET", `/people/${ANA}`],
      ["DELETE", `/people/${ANA}`],
      ["POST", `/people/${ANA}/sign-in`],
      ["POST", `/people/${ANA}/sign-in/code`],
      ["GET", "/nowhere"],
    ] as const) {
      expect((await at.app.request(path, { method })).status).toBe(401);
      expect((await at.ask(method, path, undefined, `${TOKEN}x`)).status).toBe(401);
    }
    expect(await at.people()).toEqual([]);
  });

  it("a person is a fingerprint: any other name opens no folder", async () => {
    await using at = await runner();
    for (const key of ["..%2f..", "A".repeat(64), "a".repeat(63), "x"])
      expect((await at.ask("POST", `/people/${key}/sign-in`, { way: "plan" })).status).toBe(404);
    expect(await at.people()).toEqual([]);
  });
});

describe("signing in", () => {
  const state = async (at: Awaited<ReturnType<typeof runner>>, person: string) =>
    (await at.ask("GET", `/people/${person}`)).json();
  const OUT = { state: "signed-out", plan: null };

  it("answers the provider's address, takes the code once, then says the plan alone", async () => {
    await using at = await runner();
    expect(await state(at, ANA)).toEqual(OUT);
    const begun = await at.ask("POST", `/people/${ANA}/sign-in`, { way: "plan" });
    expect(await begun.json()).toEqual({
      address: expect.stringMatching(/^https:\/\/claude\.ai\/oauth\/authorize\?z-\w+$/),
    });
    const code = await at.ask("POST", `/people/${ANA}/sign-in/code`, { code: "good#code" });
    expect(await code.json()).toEqual({ accepted: true, state: "ready", plan: "max" });
    expect(await state(at, ANA)).toEqual({ state: "ready", plan: "max" });
    expect(await state(at, BEN)).toEqual(OUT);
    // Its sign-in is over: a second code reaches no one.
    const again = await at.ask("POST", `/people/${ANA}/sign-in/code`, { code: "good#code" });
    expect(await again.json()).toEqual({ accepted: false, reason: "refused" });
  });

  it("shuts none of the program's own ways in", async () => {
    await using at = await runner();
    const flags: unknown[] = [];
    for (const way of ["plan", "console", "sso"]) {
      await at.ask("POST", `/people/${ANA}/sign-in`, { way });
      flags.push((await at.of(ANA, "way"))?.trim());
    }
    expect(flags).toEqual(["--claudeai", "--console", "--sso"]);
  });

  it("answers nothing for an address that is not the provider's, and leaves nothing", async () => {
    await using at = await runner({
      address: "https://claude.ai.evil.test/oauth/authorize?a",
      addressMs: 300,
    });
    const begun = await at.ask("POST", `/people/${ANA}/sign-in`, { way: "plan" });
    expect(begun.status).toBe(503);
    expect(await begun.text()).not.toContain("evil");
    await until("the folder to go", async () => (await at.people()).length === 0);
  });

  it("an incomplete code may be pasted again; a refused one ends it, with nothing left", async () => {
    await using at = await runner();
    await at.ask("POST", `/people/${ANA}/sign-in`, { way: "plan" });
    const half = await at.ask("POST", `/people/${ANA}/sign-in/code`, { code: "good" });
    expect(await half.json()).toEqual({ accepted: false, reason: "incomplete" });
    const whole = await at.ask("POST", `/people/${ANA}/sign-in/code`, { code: "good#code" });
    expect(await whole.json()).toMatchObject({ accepted: true });

    await at.ask("POST", `/people/${BEN}/sign-in`, { way: "plan" });
    const refused = await at.ask("POST", `/people/${BEN}/sign-in/code`, { code: CODE });
    expect(await refused.json()).toEqual({ accepted: false, reason: "refused" });
    await until("the folder to go", async () => !(await at.people()).includes(BEN));
  });

  it("a second sign-in takes the place of the first, and a refused one keeps who was in", async () => {
    await using at = await runner();
    const first = await (await at.ask("POST", `/people/${ANA}/sign-in`, { way: "plan" })).json();
    const second = await (await at.ask("POST", `/people/${ANA}/sign-in`, { way: "plan" })).json();
    expect(second).not.toEqual(first);
    const code = await at.ask("POST", `/people/${ANA}/sign-in/code`, { code: "good#code" });
    expect(await code.json()).toMatchObject({ accepted: true });
    await at.ask("POST", `/people/${ANA}/sign-in`, { way: "console" });
    await at.ask("POST", `/people/${ANA}/sign-in/code`, { code: CODE });
    expect(await state(at, ANA)).toEqual({ state: "ready", plan: "max" });
  });

  it("left in the middle, it ends by itself and leaves nothing behind", async () => {
    await using at = await runner({ signInMs: 400 });
    await at.ask("POST", `/people/${ANA}/sign-in`, { way: "plan" });
    expect(await at.people()).toEqual([ANA]);
    await until("the folder to go", async () => (await at.people()).length === 0);
  });

  it("the code is in no answer, no log and no file", async () => {
    await using at = await runner();
    const said: string[] = [];
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
      spyOn(console, level).mockImplementation((...given) => void said.push(given.join(" "))),
    );
    for (const code of [CODE, CODE.replace("#", ""), `good#${CODE}`]) {
      await at.ask("POST", `/people/${ANA}/sign-in`, { way: "plan" });
      const answer = await at.ask("POST", `/people/${ANA}/sign-in/code`, { code });
      expect(answer.status).toBe(200);
      said.push(await answer.text(), JSON.stringify([...answer.headers]));
    }
    // Refused by its form, too.
    for (const code of [`${CODE} two`, { [CODE]: 1 }, CODE.repeat(400)]) {
      const answer = await at.ask("POST", `/people/${ANA}/sign-in/code`, { code });
      expect(answer.status).toBe(400);
      said.push(await answer.text());
    }
    for (const spy of spies) spy.mockRestore();
    const files = await Array.fromAsync(new Bun.Glob("**/*").scan({ cwd: at.data, dot: true }));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) said.push(file, await Bun.file(join(at.data, file)).text());
    expect(said.join("\n")).not.toContain("a-code-nobody-may-find");
  });

  it("unplugged, the folder goes whole and no other's", async () => {
    await using at = await runner();
    await at.plug(ANA);
    await at.plug(BEN);
    expect((await at.ask("DELETE", `/people/${ANA}`)).status).toBe(204);
    expect(await at.people()).toEqual([BEN]);
    expect(await state(at, ANA)).toEqual(OUT);
    // Asked again, there is nothing to do.
    expect((await at.ask("DELETE", `/people/${ANA}`)).status).toBe(204);
  });
});

it("our code never names the file the program keeps its sign-in in", async () => {
  const sources = [
    ...(await filesIn("apps/runner/src/*.ts")),
    ...(await filesIn("packages/agents/src/*.ts")),
  ];
  expect(sources.length).toBeGreaterThan(5);
  const naming = [];
  for (const file of sources)
    if (/credentials\.json/.test(await Bun.file(join(import.meta.dir, "../../..", file)).text()))
      naming.push(file);
  expect(naming).toEqual([]);
});
