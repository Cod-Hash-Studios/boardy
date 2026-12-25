CREATE TABLE "proposal_link" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"board_id" uuid NOT NULL,
	"name" text NOT NULL,
	"places" jsonb NOT NULL,
	"token_hash" text NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "proposal_opinion" (
	"organization_id" uuid NOT NULL,
	"link_id" uuid NOT NULL,
	"place" uuid NOT NULL,
	"proposal_id" uuid NOT NULL,
	"words" text NOT NULL,
	"version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proposal_opinion_link_id_place_pk" PRIMARY KEY("link_id","place")
);
--> statement-breakpoint
ALTER TABLE "proposal" ADD COLUMN "writing" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "proposal_link_organization_id_id_idx" ON "proposal_link" USING btree ("organization_id","id");--> statement-breakpoint
ALTER TABLE "proposal_link" ADD CONSTRAINT "proposal_link_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_link" ADD CONSTRAINT "proposal_link_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_link" ADD CONSTRAINT "proposal_link_board_fk" FOREIGN KEY ("organization_id","board_id") REFERENCES "public"."board"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_opinion" ADD CONSTRAINT "proposal_opinion_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_opinion" ADD CONSTRAINT "proposal_opinion_link_fk" FOREIGN KEY ("organization_id","link_id") REFERENCES "public"."proposal_link"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_opinion" ADD CONSTRAINT "proposal_opinion_proposal_fk" FOREIGN KEY ("organization_id","proposal_id") REFERENCES "public"."proposal"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "proposal_link_token_hash_idx" ON "proposal_link" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "proposal_link_board_idx" ON "proposal_link" USING btree ("organization_id","board_id");--> statement-breakpoint
CREATE INDEX "proposal_link_created_by_idx" ON "proposal_link" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "proposal_link_expires_at_idx" ON "proposal_link" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "proposal_opinion_link_idx" ON "proposal_opinion" USING btree ("organization_id","link_id");--> statement-breakpoint
CREATE INDEX "proposal_opinion_proposal_idx" ON "proposal_opinion" USING btree ("organization_id","proposal_id");