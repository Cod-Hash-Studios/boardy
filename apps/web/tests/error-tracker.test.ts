import { describe, expect, it } from "bun:test";
import { traceHeadersReach } from "@app/testing/trace-headers";

describe("the web server's trace headers", () => {
  it("reach our API, and no other host", async () => {
    const reach = await traceHeadersReach(
      `${import.meta.dir}/..`,
      (apiOrigin) => `
        import { init } from "@sentry/nextjs";
        import { trackerOptions } from "@/lib/error-tracker";
        const settings = { dsn: "http://k@127.0.0.1:9/1", environment: "test", release: undefined, sampleRate: 1, tracesSampleRate: 0 };
        init(trackerOptions({ side: "server", apiUrl: ${JSON.stringify(apiOrigin)} }, settings));`,
    );
    expect(reach).toEqual({ api: true, foreign: false });
  }, 30_000);
});
