-- Until now the loop of a screen larger than a loop held a corner of it, not the whole. Each is
-- marked as never looked for: the daily cleanup asks for it again, and the picture shows meanwhile.
UPDATE "screen" SET "clip_at" = NULL WHERE "clip_key" IS NOT NULL AND ("w" > 640 OR "frame_h" > 1280);
