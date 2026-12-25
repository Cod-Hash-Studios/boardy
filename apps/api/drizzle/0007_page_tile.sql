CREATE TABLE "page_tile" (
	"page_id" uuid NOT NULL,
	"level" integer NOT NULL,
	"col" integer NOT NULL,
	"row" integer NOT NULL,
	"organization_id" uuid NOT NULL,
	"board_id" uuid NOT NULL,
	"image_key" text NOT NULL,
	"digest" text NOT NULL,
	"drawn_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "page_tile_page_id_level_col_row_pk" PRIMARY KEY("page_id","level","col","row")
);
--> statement-breakpoint
ALTER TABLE "page_tile" ADD CONSTRAINT "page_tile_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_tile" ADD CONSTRAINT "page_tile_image_key_stored_objects_key_fk" FOREIGN KEY ("image_key") REFERENCES "public"."stored_objects"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_tile" ADD CONSTRAINT "page_tile_page_fk" FOREIGN KEY ("organization_id","page_id") REFERENCES "public"."board_page"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_tile" ADD CONSTRAINT "page_tile_board_fk" FOREIGN KEY ("organization_id","board_id") REFERENCES "public"."board"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "page_tile_organization_page_idx" ON "page_tile" USING btree ("organization_id","page_id");--> statement-breakpoint
CREATE INDEX "page_tile_organization_board_idx" ON "page_tile" USING btree ("organization_id","board_id");--> statement-breakpoint
CREATE INDEX "page_tile_image_key_idx" ON "page_tile" USING btree ("image_key");