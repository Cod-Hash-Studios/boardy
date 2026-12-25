CREATE TABLE "page_sheet" (
	"page_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"board_id" uuid NOT NULL,
	"image_key" text NOT NULL,
	"screens" jsonb NOT NULL,
	"drawn_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "page_sheet" ADD CONSTRAINT "page_sheet_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_sheet" ADD CONSTRAINT "page_sheet_image_key_stored_objects_key_fk" FOREIGN KEY ("image_key") REFERENCES "public"."stored_objects"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_sheet" ADD CONSTRAINT "page_sheet_page_fk" FOREIGN KEY ("organization_id","page_id") REFERENCES "public"."board_page"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_sheet" ADD CONSTRAINT "page_sheet_board_fk" FOREIGN KEY ("organization_id","board_id") REFERENCES "public"."board"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "page_sheet_organization_page_idx" ON "page_sheet" USING btree ("organization_id","page_id");--> statement-breakpoint
CREATE INDEX "page_sheet_organization_board_idx" ON "page_sheet" USING btree ("organization_id","board_id");--> statement-breakpoint
CREATE INDEX "page_sheet_image_key_idx" ON "page_sheet" USING btree ("image_key");