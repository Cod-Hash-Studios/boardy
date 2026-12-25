import { sql } from "drizzle-orm";
import { type Listener, openListener } from "../../db/client";
import type { Grant } from "../../db/tenant";
import { executor } from "../../db/tenant";
import { channelOf } from "./channel";

export async function notifyOrganization(grant: Grant, payload: string): Promise<void> {
  await executor().execute(sql`select pg_notify(${channelOf(grant)}, ${payload})`);
}

export async function notifyPing(channel: string, nonce: string): Promise<void> {
  await executor().execute(sql`select pg_notify(${channel}, ${nonce})`);
}

export function openListenerConnection(): Listener {
  return openListener();
}
