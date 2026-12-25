CREATE TYPE "public"."board_publication_device" AS ENUM('auto', 'phone', 'desktop');--> statement-breakpoint
CREATE TABLE "board_publication" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"board_id" uuid NOT NULL,
	"page_id" uuid NOT NULL,
	"section_id" uuid,
	"start_screen_id" uuid,
	"name" text NOT NULL,
	"device" "board_publication_device" DEFAULT 'auto' NOT NULL,
	"token" text NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "board_publication" ADD CONSTRAINT "board_publication_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_publication" ADD CONSTRAINT "board_publication_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_publication" ADD CONSTRAINT "board_publication_board_fk" FOREIGN KEY ("organization_id","board_id") REFERENCES "public"."board"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_publication" ADD CONSTRAINT "board_publication_page_fk" FOREIGN KEY ("organization_id","page_id") REFERENCES "public"."board_page"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_publication" ADD CONSTRAINT "board_publication_section_fk" FOREIGN KEY ("organization_id","section_id") REFERENCES "public"."board_node"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "board_publication_token_idx" ON "board_publication" USING btree ("token");--> statement-breakpoint
CREATE INDEX "board_publication_organization_board_idx" ON "board_publication" USING btree ("organization_id","board_id");--> statement-breakpoint
CREATE INDEX "board_publication_organization_page_idx" ON "board_publication" USING btree ("organization_id","page_id");--> statement-breakpoint
CREATE INDEX "board_publication_organization_section_idx" ON "board_publication" USING btree ("organization_id","section_id");--> statement-breakpoint
CREATE INDEX "board_publication_created_by_user_idx" ON "board_publication" USING btree ("created_by_user_id");