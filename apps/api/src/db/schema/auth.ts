import { DEFAULT_LOCALE } from "@app/types";
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Better Auth's tables (core, admin and organization plugins), with its
 * default column names so the adapter needs no mapping.
 *
 * `role` columns stay `text`: Better Auth may store several roles
 * comma-separated. The allowed values are typed in `@app/types`.
 */

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
};

export const user = pgTable(
  "user",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    emailVerified: boolean("email_verified").default(false).notNull(),
    image: text("image"),
    // admin plugin
    role: text("role").default("user").notNull(),
    banned: boolean("banned").default(false).notNull(),
    banReason: text("ban_reason"),
    banExpires: timestamp("ban_expires", { withTimezone: true }),
    // app preference (additionalFields)
    locale: text("locale").default(DEFAULT_LOCALE).notNull(),
    /** The name's revision, raised by `PATCH /api/v1/me` alone. Better Auth's inserts take the default. */
    revision: integer("revision").default(1).notNull(),
    /** A guest's account, opened without an address. `false` once an address is linked. */
    isAnonymous: boolean("is_anonymous").default(false).notNull(),
    /** The app stores' review account. Only `jobs/review-account.ts` writes it, and the review door signs in no other. */
    isReviewAccount: boolean("is_review_account").default(false).notNull(),
    /** Set by the onboarding's last step (ONB-01, ONB-03, ONB-06): until then, every page of the app sends there. */
    onboardedAt: timestamp("onboarded_at", { withTimezone: true }),
    /** The organization a session set active last, where the next sign-in lands (AUTH-11). */
    lastOrganizationId: uuid("last_organization_id").references(
      (): AnyPgColumn => organization.id,
      { onDelete: "set null" },
    ),
    ...timestamps,
  },
  // Better Auth lowercases emails. The expression index keeps other writers,
  // such as imports and seeds, case-insensitive too.
  (table) => [
    // Every comma-separated element must be a known role, with no spaces.
    check("user_role_valid", sql`${table.role} ~ '^(user|admin)(,(user|admin))*$'`),
    // Operators are rare, so a partial index finds them without every other row.
    index("user_admin_idx").on(table.role).where(sql`${table.role} <> 'user'`),
    uniqueIndex("user_email_lower_idx").on(sql`lower(${table.email})`),
    // Better Auth queries the bare column, which the expression index cannot serve.
    uniqueIndex("user_email_idx").on(table.email),
    // The organization's deletion sets it null on every person who used it last.
    index("user_last_organization_id_idx").on(table.lastOrganizationId),
    // For the cleanup's sweep of abandoned guests, who are few.
    index("user_anonymous_created_at_idx").on(table.createdAt).where(sql`${table.isAnonymous}`),
  ],
);

export const session = pgTable(
  "session",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: text("token").notNull().unique(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    // organization plugin
    activeOrganizationId: uuid("active_organization_id").references(
      (): AnyPgColumn => organization.id,
      { onDelete: "set null" },
    ),
    // admin plugin. `cascade`: an impersonation must not outlive the operator's
    // account and write audit entries naming someone gone.
    impersonatedBy: uuid("impersonated_by").references(() => user.id, { onDelete: "cascade" }),
    ...timestamps,
  },
  (table) => [
    index("session_user_id_idx").on(table.userId),
    index("session_expires_at_idx").on(table.expiresAt),
    index("session_active_organization_id_idx").on(table.activeOrganizationId),
    // Impersonation sessions are rare, so the index carries only them.
    index("session_impersonated_by_idx")
      .on(table.impersonatedBy)
      .where(sql`${table.impersonatedBy} is not null`),
  ],
);

export const account = pgTable(
  "account",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    ...timestamps,
  },
  (table) => [
    index("account_user_id_idx").on(table.userId),
    // Better Auth finds an account by this pair and fails when two rows match.
    uniqueIndex("account_provider_account_idx").on(table.providerId, table.accountId),
  ],
);

export const verification = pgTable(
  "verification",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ...timestamps,
  },
  (table) => [
    index("verification_identifier_idx").on(table.identifier),
    // Better Auth deletes expired rows on every lookup: keep that cheap.
    index("verification_expires_at_idx").on(table.expiresAt),
  ],
);

export const organization = pgTable(
  "organization",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    logo: text("logo"),
    metadata: text("metadata"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    /**
     * When deletion was asked for. From then on nobody is a member and no read
     * finds it, until the worker purges it. Better Auth's schema check allows the extra field.
     */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    /**
     * When its last purge failed, by the database's clock. The purge skips it
     * for `PURGE_RETRY_AFTER`, so failing organizations do not starve the others.
     */
    purgeFailedAt: timestamp("purge_failed_at", { withTimezone: true }),
    /** The name's revision, raised by `PATCH /api/v1/organization` alone. */
    revision: integer("revision").default(1).notNull(),
  },
  (table) => [
    uniqueIndex("organization_slug_idx").on(table.slug),
    // The purge reads this every minute, so it must not scan every organization.
    index("organization_deleted_at_idx")
      .on(table.deletedAt, table.id)
      .where(sql`${table.deletedAt} is not null`),
  ],
);

export const member = pgTable(
  "member",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role").default("viewer").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    // `member_organization_user_idx` leads with the organization and serves
    // the foreign key, so no index on the column alone is needed.
    index("member_user_id_idx").on(table.userId),
    uniqueIndex("member_organization_user_idx").on(table.organizationId, table.userId),
  ],
);

export const invitation = pgTable(
  "invitation",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role"),
    status: text("status").default("pending").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    inviterId: uuid("inviter_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [
    index("invitation_organization_id_idx").on(table.organizationId),
    index("invitation_status_expires_at_idx").on(table.status, table.expiresAt),
    // Better Auth finds the lowercased address by equality. The erasure finds
    // it in any case, across organizations (`deleteInvitationsTo`).
    index("invitation_email_idx").on(table.email),
    index("invitation_email_lower_idx").on(sql`lower(${table.email})`),
    index("invitation_inviter_id_idx").on(table.inviterId),
    // One pending invitation per address. Better Auth checks in a separate
    // statement, so two at once would both pass. The second now gets a 409.
    uniqueIndex("invitation_pending_email_idx")
      .on(table.organizationId, sql`lower(${table.email})`)
      .where(sql`${table.status} = 'pending'`),
  ],
);

/** Better Auth's tables by model name, for its adapter. The client itself holds no schema. */
export const BETTER_AUTH_MODELS = {
  user,
  session,
  account,
  verification,
  organization,
  member,
  invitation,
} as const;
