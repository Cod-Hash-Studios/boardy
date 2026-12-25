ALTER TABLE "screen" ADD COLUMN "image_thumb_key" text;--> statement-breakpoint
ALTER TABLE "screen" ADD CONSTRAINT "screen_image_thumb_key_stored_objects_key_fk" FOREIGN KEY ("image_thumb_key") REFERENCES "public"."stored_objects"("key") ON DELETE restrict ON UPDATE no action NOT VALID;
