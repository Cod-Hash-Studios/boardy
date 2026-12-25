import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { type Peer, startPeer } from "@app/testing/peer";
import { withScope } from "@sentry/bun";
import { reportError } from "../../../src/common/observability";
import { flushVendors } from "../../../src/common/shutdown";
import { trackerClient } from "../../../src/integrations/sentry";

/**
 * Without it, a fault reported in a job's last attempt before SIGTERM is dropped at exit.
 * Sentry is a loopback peer on the test's own scope, as in `sentry.test.ts`.
 */
let peer: Peer | null = null;
const spies: { mockRestore: () => void }[] = [];
afterEach(async () => {
  for (const spy of spies.splice(0)) spy.mockRestore();
  await peer?.stop();
  peer = null;
});

describe("flushVendors", () => {
  it("sends on a fault the error tracker still holds, before it resolves", async () => {
    spies.push(spyOn(console, "error").mockImplementation(() => {}));
    const events: string[] = [];
    peer = startPeer(async (request) => {
      const [, header = "{}"] = (await request.text()).split("\n");
      if ((JSON.parse(header) as { type?: string }).type === "event") events.push(header);
      return Response.json({ id: "0" });
    });
    const client = trackerClient({
      dsn: `${peer.origin.replace("http://", "http://publickey@")}/42`,
      environment: "test",
      release: undefined,
      sampleRate: 1,
    });

    await withScope(async (scope) => {
      scope.setClient(client);
      reportError("job attempt failed", new Error("the last attempt"), { job: "cleanup" });
      await flushVendors(5_000);
    });

    // No wait: the stop closes the database and exits right after.
    expect(events).toHaveLength(1);
  });
});
