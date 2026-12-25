-- migrate:up transaction:false
CREATE INDEX CONCURRENTLY IF NOT EXISTS "screen_image_sharp_key_idx" ON "screen" USING btree ("image_sharp_key");
