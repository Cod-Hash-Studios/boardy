DROP INDEX "screen_board_path_idx";--> statement-breakpoint
ALTER TABLE "variables_sheet" ADD COLUMN "written_by_agent_link_id" uuid;--> statement-breakpoint
ALTER TABLE "variables_sheet" ADD COLUMN "previous_file_key" text;--> statement-breakpoint
-- squawk-ignore constraint-missing-not-valid, adding-foreign-key-constraint -- one row a project, its column added empty just above: checked in an instant
ALTER TABLE "variables_sheet" ADD CONSTRAINT "variables_sheet_previous_file_key_stored_objects_key_fk" FOREIGN KEY ("previous_file_key") REFERENCES "public"."stored_objects"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- squawk-ignore require-concurrent-index-creation -- one row a project: built in an instant
CREATE INDEX "variables_sheet_previous_file_key_idx" ON "variables_sheet" USING btree ("previous_file_key");
