import {
  account,
  invitation,
  member,
  organization,
  session,
  user,
  verification,
} from "../../db/schema/auth";
import type { TableDescriptor } from "../../db/table-descriptor";

export const AUTH_TABLES = [
  // First, because taking an admin away locks the admins' accounts first.
  { table: user, tenancy: "person", owner: user.id, lockRank: 1 },
  { table: session, tenancy: "person", owner: session.userId, secrets: [session.token] },
  {
    table: account,
    tenancy: "person",
    owner: account.userId,
    secrets: [account.password, account.accessToken, account.refreshToken, account.idToken],
  },
  { table: verification, tenancy: "global" },
  { table: organization, tenancy: "global", lockRank: 2 },
  // A membership is read by its person, `organization_id` naming where.
  { table: member, tenancy: "person", owner: member.userId, lockRank: 3 },
  { table: invitation, tenancy: "tenant", lockRank: 3 },
] as const satisfies readonly TableDescriptor[];
