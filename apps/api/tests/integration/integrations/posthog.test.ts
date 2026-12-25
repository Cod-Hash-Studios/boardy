import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { type Peer, startPeer } from "@app/testing/peer";
import { until } from "@app/testing/wait";
import { withTransaction } from "../../../src/db/tenant";
import { startAnalytics, stopAnalytics, track } from "../../../src/integrations/posthog";
import { resetDb } from "../../helpers/db";

/** Uses its own event, since the API declares none once the example is removed. */
type Sent = {
  event: string;
  distinct_id?: string;
  properties: Record<string, unknown>;
};

const PROBE_EVENT = "probe_happened" as Parameters<typeof track>[0];
const properties = { kind: "probe" } as unknown as Parameters<typeof track>[1];
const subject = (consentedToAnalytics: boolean) => ({
  userId: "00000000-0000-4000-8000-000000000001",
  organizationId: "00000000-0000-4000-8000-000000000002",
  consentedToAnalytics,
});

describe("an analytics event of the API", () => {
  let peer: Peer;
  let sent: Sent[];

  beforeEach(async () => {
    await resetDb();
    sent = [];
    peer = startPeer(async (request) => {
      if (new URL(request.url).pathname === "/i/v1/analytics/events")
        sent.push(...((await request.json()) as { batch: Sent[] }).batch);
      return Response.json({ results: {} });
    });
    startAnalytics({ key: "phc_test", host: peer.origin, apiHost: peer.origin, flushAt: 1 });
  });

  afterEach(async () => {
    await stopAnalytics(5_000);
    await peer.stop();
  });

  it("names its person with the consent, and none without, grouped under its organization", async () => {
    track(PROBE_EVENT, properties, subject(true));
    track(PROBE_EVENT, properties, subject(false));
    await until("both events", () => sent.length === 2);
    // They arrive in any order, so they are told apart by whom they name.
    const consented = sent.find((event) => event.distinct_id === subject(true).userId);
    const anonymous = sent.find((event) => event !== consented);
    expect(consented?.properties.$groups).toEqual({ organization: subject(true).organizationId });
    expect(JSON.stringify(consented)).not.toContain("process_person_profile");
    expect(anonymous?.properties.$groups).toEqual({ organization: subject(true).organizationId });
    expect(anonymous?.properties.kind).toBe("probe");
    // The SDK carries the no-person flag in the event's options.
    expect(JSON.stringify(anonymous)).toContain('"process_person_profile":false');
  });

  it("refuses an event inside an open transaction, which may yet roll back", async () => {
    const refused = await withTransaction(async () => {
      try {
        track(PROBE_EVENT, properties, subject(true));
        return "sent";
      } catch (error) {
        return (error as Error).message;
      }
    });
    expect(refused).toContain("transaction");
    // The control: the same event, outside, leaves.
    track(PROBE_EVENT, properties, subject(true));
    await until("the event outside", () => sent.length === 1);
  });
});
