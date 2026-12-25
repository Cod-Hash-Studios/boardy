ALTER TABLE "proposal_screen" ADD COLUMN "image_key" text;--> statement-breakpoint
ALTER TABLE "proposal_screen" ADD COLUMN "image_of" text;--> statement-breakpoint
ALTER TABLE "proposal_screen" ADD COLUMN "image_width" integer;--> statement-breakpoint
ALTER TABLE "proposal_screen" ADD COLUMN "image_drawn_at" timestamp with time zone;--> statement-breakpoint
-- squawk-ignore constraint-missing-not-valid, adding-foreign-key-constraint -- a few rows a board, their column added empty just above: checked in an instant
ALTER TABLE "proposal_screen" ADD CONSTRAINT "proposal_screen_image_key_stored_objects_key_fk" FOREIGN KEY ("image_key") REFERENCES "public"."stored_objects"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- squawk-ignore require-concurrent-index-creation -- a few rows a board: built in an instant
CREATE INDEX "proposal_screen_image_key_idx" ON "proposal_screen" USING btree ("image_key");