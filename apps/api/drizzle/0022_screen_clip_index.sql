-- migrate:up transaction:false
CREATE INDEX CONCURRENTLY IF NOT EXISTS "screen_clip_key_idx" ON "screen" USING btree ("clip_key");
