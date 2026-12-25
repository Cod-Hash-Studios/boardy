ALTER TABLE "comment_thread" ADD COLUMN "element" jsonb;--> statement-breakpoint
ALTER TABLE "comment_thread" ADD COLUMN "element_sought_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "screen" ADD COLUMN "file_ids" jsonb;