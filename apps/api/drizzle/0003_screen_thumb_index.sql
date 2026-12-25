-- migrate:up transaction:false
CREATE INDEX CONCURRENTLY IF NOT EXISTS "screen_image_thumb_key_idx" ON "screen" USING btree ("image_thumb_key");
