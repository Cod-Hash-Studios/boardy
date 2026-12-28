CREATE TYPE "public"."start_step" AS ENUM('references', 'app', 'agent');--> statement-breakpoint
CREATE TABLE "start" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"board_id" uuid NOT NULL,
	"step" "start_step" DEFAULT 'references' NOT NULL,
	"words" text NOT NULL,
	"references" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "start" ADD CONSTRAINT "start_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "start" ADD CONSTRAINT "start_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "start" ADD CONSTRAINT "start_board_id_board_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."board"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "start_organization_id_idx" ON "start" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "start_board_id_idx" ON "start" USING btree ("board_id");