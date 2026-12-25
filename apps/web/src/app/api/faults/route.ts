import { notFound } from "next/navigation";
import { publicEnv } from "@/config/env.public";
import { relayFaults } from "@/lib/fault-relay";

/** Relays browser error reports. A static route, so it wins over the `[...path]` API proxy. */
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return (await relayFaults(request, { dsn: publicEnv.sentry.dsn })) ?? notFound();
}
