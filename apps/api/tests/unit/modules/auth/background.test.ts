import { describe, expect, it } from "bun:test";
import { createBackgroundTasks } from "../../../../src/modules/auth/background";

/**
 * Held so the API's stop waits for them within its bound. Each case holds its own set,
 * since the process's is shared by every test that sends.
 */
describe("Better Auth's background tasks", () => {
  it("are waited for by the stop until each settles, a failed one included", async () => {
    const tasks = createBackgroundTasks();
    let sent = false;
    tasks.track(Bun.sleep(30).then(() => (sent = true)));
    tasks.track(Promise.reject(new Error("provider down")));
    expect(await tasks.settle(5_000)).toBe(0);
    expect(sent).toBe(true);
  });

  it("are given up on past the bound, the stop told how many", async () => {
    const tasks = createBackgroundTasks();
    let release: () => void = () => undefined;
    tasks.track(new Promise<void>((resolve) => (release = resolve)));
    // The held task never ends, so the count of one is the bound kept.
    expect(await tasks.settle(30)).toBe(1);
    release();
    expect(await tasks.settle(5_000)).toBe(0);
  });

  it("answer at once when none is running", async () => {
    expect(await createBackgroundTasks().settle(5_000)).toBe(0);
  });
});
