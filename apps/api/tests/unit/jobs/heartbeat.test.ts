import { describe, expect, it } from "bun:test";
import { DAY, HOUR } from "@app/utils/time";
import { overdueJobs } from "../../../src/jobs/heartbeat";

const now = new Date("2026-10-24T12:00:00.000Z");
const ago = (ms: number) => new Date(now.getTime() - ms);

describe("overdueJobs", () => {
  it("calls a daily job overdue once no run succeeded for two days", () => {
    const beats = [
      {
        name: "late",
        periodMs: DAY,
        lastSucceededAt: ago(2 * DAY + HOUR),
        queueCreatedAt: ago(30 * DAY),
      },
      {
        name: "fine",
        periodMs: DAY,
        lastSucceededAt: ago(DAY + HOUR),
        queueCreatedAt: ago(30 * DAY),
      },
    ];
    expect(overdueJobs(beats, now)).toEqual([
      {
        job: "late",
        lastSucceededAt: ago(2 * DAY + HOUR).toISOString(),
        overdueSince: ago(HOUR).toISOString(),
      },
    ]);
  });

  it("measures a job that never succeeded from its queue's creation", () => {
    const fresh = { name: "new", periodMs: DAY, lastSucceededAt: null, queueCreatedAt: ago(HOUR) };
    const stuck = {
      name: "stuck",
      periodMs: DAY,
      lastSucceededAt: null,
      queueCreatedAt: ago(3 * DAY),
    };
    expect(overdueJobs([fresh, stuck], now).map(({ job }) => job)).toEqual(["stuck"]);
  });

  it("calls nothing overdue for a schedule with no next occurrence", () => {
    const ended = {
      name: "ended",
      periodMs: 0,
      lastSucceededAt: null,
      queueCreatedAt: ago(90 * DAY),
    };
    expect(overdueJobs([ended], now)).toEqual([]);
  });
});
