ALTER TABLE "screen" ADD COLUMN "image_sharp_key" text;--> statement-breakpoint
ALTER TABLE "screen" ADD COLUMN "image_sharp_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "screen" ADD CONSTRAINT "screen_image_sharp_key_stored_objects_key_fk" FOREIGN KEY ("image_sharp_key") REFERENCES "public"."stored_objects"("key") ON DELETE restrict ON UPDATE no action NOT VALID;