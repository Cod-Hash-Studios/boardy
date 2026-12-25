ALTER TYPE "public"."board_version_kind" ADD VALUE 'delivered' AFTER 'restore';--> statement-breakpoint
CREATE TABLE "design_origin" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"board_id" uuid NOT NULL,
	"path" text NOT NULL,
	"source_board_id" uuid NOT NULL,
	"sha256" text NOT NULL,
	"replaced_sha256" text,
	"taken_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "design_origin" ADD CONSTRAINT "design_origin_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "design_origin" ADD CONSTRAINT "design_origin_board_fk" FOREIGN KEY ("organization_id","board_id") REFERENCES "public"."board"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "design_origin_board_path_idx" ON "design_origin" USING btree ("organization_id","board_id","path","sha256");