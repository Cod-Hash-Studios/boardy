import type { StartReference } from "@app/types/modules/start/dto";
import { START_STEPS } from "@app/types/modules/start/enums";
import { sql } from "drizzle-orm";
import { index, jsonb, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { organization, user } from "../../db/schema/auth";
import { boards } from "../boards/schema";

export const startStepEnum = pgEnum("start_step", START_STEPS);

/**
 * What a person nobody invited wants to make, one row each, from their first words to their agent
 * drawing them (STA-14). An ended one stays, so it is never begun again.
 */
export const starts = pgTable(
  "start",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    boardId: uuid("board_id")
      .notNull()
      .references(() => boards.id, { onDelete: "cascade" }),
    step: startStepEnum("step").default("references").notNull(),
    words: text("words").notNull(),
    references: jsonb("references").$type<StartReference[]>().default(sql`'[]'::jsonb`).notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("start_organization_id_idx").on(table.organizationId),
    index("start_board_id_idx").on(table.boardId),
  ],
);
