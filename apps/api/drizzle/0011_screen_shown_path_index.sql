-- migrate:up transaction:false
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "screen_board_shown_path_idx" ON "screen" USING btree ("board_id","path") WHERE "screen"."archived_at" is null and "screen"."held_by" is null;
