import postgres from "postgres";
import { e2eDatabaseUrl } from "./database-url";

// Direct database access for what the product has no screen for: an emailed
// token, an operator-granted role, the clean-up. One connection per worker.
let client: ReturnType<typeof postgres> | null = null;

/** A module's own helpers, beside its spec, write through it too. */
export function sql(): ReturnType<typeof postgres> {
  client ??= postgres(e2eDatabaseUrl(), { max: 1 });
  return client;
}

// Retries a deadlock (`40P01`): two workers' teardowns cascade through shared
// rows in two orders. Postgres rolled the statement back, so a retry is safe.
async function pastDeadlocks<T>(statement: () => Promise<T>, attempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await statement();
    } catch (error) {
      if (attempt >= attempts || (error as { code?: string }).code !== "40P01") throw error;
    }
  }
}

export async function closeDb(): Promise<void> {
  await client?.end();
  client = null;
}

/** Also deletes every organization they own, with its rows. */
export async function deleteAccounts(emails: string[]): Promise<void> {
  if (emails.length === 0) return;
  await pastDeadlocks(
    () => sql()`
      delete from organization where id in (
        select m.organization_id from member m
        join "user" u on u.id = m.user_id
        where u.email in ${sql()(emails)} and m.role like '%owner%'
      )
    `,
  );
  await pastDeadlocks(() => sql()`delete from "user" where email in ${sql()(emails)}`);
}

/** Deletes them whoever is still in them, for one whose owner a test removed. */
export async function deleteOrganizations(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await pastDeadlocks(() => sql()`delete from organization where id in ${sql()(ids)}`);
}

/** What `ADMIN_EMAILS` does at account creation, for an account that already exists. */
export async function promoteToPlatformAdmin(userId: string): Promise<void> {
  await sql()`update "user" set role = 'admin' where id = ${userId}`;
}

export async function userExists(email: string): Promise<boolean> {
  const rows = await sql()`select 1 from "user" where email = ${email}`;
  return rows.length > 0;
}

export async function readInvitationId(email: string): Promise<string> {
  const rows = await sql()<{ id: string }[]>`
    select id from invitation
    where email = ${email} and status = 'pending'
    order by created_at desc
    limit 1
  `;
  if (!rows[0]) throw new Error(`No pending invitation for ${email}`);
  return rows[0].id;
}

/** Runs an invitation's month out and marks it, as the clock and the cleanup would. */
export async function expireInvitation(id: string): Promise<void> {
  await sql()`
    update invitation set expires_at = now() - interval '1 minute', status = 'expired'
    where id = ${id}
  `;
}

export async function readDeleteAccountToken(userId: string): Promise<string> {
  const rows = await sql()<{ identifier: string }[]>`
    select identifier from verification
    where value = ${userId} and identifier like 'delete-account-%'
    order by created_at desc
    limit 1
  `;
  if (!rows[0]) throw new Error(`No deletion token for user ${userId}`);
  return rows[0].identifier.replace("delete-account-", "");
}

export async function readAuditActions(
  organizationId: string,
): Promise<{ action: string; actorLabel: string | null; metadata: unknown }[]> {
  return sql()<{ action: string; actorLabel: string | null; metadata: unknown }[]>`
    select action, actor_label as "actorLabel", metadata
    from audit_log
    where organization_id = ${organizationId}
    order by created_at desc
  `;
}

export async function readDevices(
  userId: string,
): Promise<{ installationId: string; fid: string; platform: string }[]> {
  return sql()<{ installationId: string; fid: string; platform: string }[]>`
    select installation_id as "installationId", fid, platform
    from devices
    where user_id = ${userId}
    order by created_at, installation_id
  `;
}

/** Writes a row as `notify()` would, since the e2e stack runs no worker. */
export async function insertNotification(input: {
  userId: string;
  organizationId: string | null;
  type: string;
  params: Record<string, string | number>;
}): Promise<string> {
  const [row] = await sql()`
    insert into notifications (user_id, organization_id, type, params, in_inbox)
    values (${input.userId}, ${input.organizationId}, ${input.type}, ${sql().json(input.params)}, true)
    returning id
  `;
  if (!row) throw new Error("an insert answers its row");
  return row.id as string;
}

/** `count` unread rows of the core `broadcast_sent` type, which outlives the example's removal. */
export async function insertBroadcastRows(
  account: { userId: string; organization: { id: string } | null },
  count = 1,
): Promise<void> {
  for (let n = 0; n < count; n++)
    await insertNotification({
      userId: account.userId,
      organizationId: account.organization?.id ?? null,
      type: "broadcast_sent",
      params: { broadcastId: crypto.randomUUID() },
    });
}
