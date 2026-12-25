ALTER TABLE "screen_part" ADD COLUMN "loads" jsonb;--> statement-breakpoint
ALTER TABLE "screen" ADD COLUMN "loads" jsonb;--> statement-breakpoint
ALTER TABLE "screen" ADD COLUMN "image_failure" jsonb;--> statement-breakpoint
ALTER TABLE "variables_sheet" ADD COLUMN "loads" jsonb;