ALTER TABLE "screen" ADD COLUMN "clip_key" text;--> statement-breakpoint
ALTER TABLE "screen" ADD COLUMN "clip_bytes" integer;--> statement-breakpoint
ALTER TABLE "screen" ADD COLUMN "clip_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "screen" ADD COLUMN "starts" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "screen" ADD CONSTRAINT "screen_clip_key_stored_objects_key_fk" FOREIGN KEY ("clip_key") REFERENCES "public"."stored_objects"("key") ON DELETE restrict ON UPDATE no action NOT VALID;