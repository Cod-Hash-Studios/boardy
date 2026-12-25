CREATE TABLE "design_change" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"board_id" uuid NOT NULL,
	"files" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"undone_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "design_change" ADD CONSTRAINT "design_change_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_change" ADD CONSTRAINT "design_change_board_fk" FOREIGN KEY ("organization_id","board_id") REFERENCES "public"."board"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "design_change_organization_id_id_idx" ON "design_change" USING btree ("organization_id","id");--> statement-breakpoint
CREATE INDEX "design_change_board_idx" ON "design_change" USING btree ("organization_id","board_id");