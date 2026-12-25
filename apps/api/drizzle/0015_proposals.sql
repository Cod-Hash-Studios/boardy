CREATE TYPE "public"."proposal_state" AS ENUM('open', 'kept', 'discarded');--> statement-breakpoint
CREATE TABLE "proposal_screen" (
	"organization_id" uuid NOT NULL,
	"proposal_id" uuid NOT NULL,
	"screen_id" uuid NOT NULL,
	"base_key" text NOT NULL,
	"base_sha256" text NOT NULL,
	"base_bytes" bigint NOT NULL,
	"file_key" text,
	"file_bytes" bigint DEFAULT 0 NOT NULL,
	"kept_sha256" text,
	"before_key" text,
	"before_versions" jsonb,
	"before_bytes" bigint,
	"elements" jsonb NOT NULL,
	CONSTRAINT "proposal_screen_proposal_id_screen_id_pk" PRIMARY KEY("proposal_id","screen_id"),
	CONSTRAINT "proposal_screen_kept" CHECK (("proposal_screen"."kept_sha256" is null) = ("proposal_screen"."before_key" is null))
);
--> statement-breakpoint
CREATE TABLE "proposal" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"board_id" uuid NOT NULL,
	"screen_id" uuid,
	"section_id" uuid,
	"letter" text NOT NULL,
	"name" text NOT NULL,
	"note" text NOT NULL,
	"difference" jsonb NOT NULL,
	"size_bytes" integer NOT NULL,
	"state" "proposal_state" DEFAULT 'open' NOT NULL,
	"author_user_id" uuid,
	"author_agent_link_id" uuid,
	"decided_at" timestamp with time zone,
	"decided_by_user_id" uuid,
	"decided_through_agent_link_id" uuid,
	"decision_reason" text,
	"decision_said" text,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proposal_decided" CHECK (("proposal"."state" = 'open') = ("proposal"."decided_at" is null)),
	CONSTRAINT "proposal_target" CHECK (("proposal"."screen_id" is null) <> ("proposal"."section_id" is null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "proposal_organization_id_id_idx" ON "proposal" USING btree ("organization_id","id");--> statement-breakpoint
ALTER TABLE "proposal_screen" ADD CONSTRAINT "proposal_screen_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_screen" ADD CONSTRAINT "proposal_screen_base_key_stored_objects_key_fk" FOREIGN KEY ("base_key") REFERENCES "public"."stored_objects"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_screen" ADD CONSTRAINT "proposal_screen_file_key_stored_objects_key_fk" FOREIGN KEY ("file_key") REFERENCES "public"."stored_objects"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_screen" ADD CONSTRAINT "proposal_screen_before_key_stored_objects_key_fk" FOREIGN KEY ("before_key") REFERENCES "public"."stored_objects"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_screen" ADD CONSTRAINT "proposal_screen_proposal_fk" FOREIGN KEY ("organization_id","proposal_id") REFERENCES "public"."proposal"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal_screen" ADD CONSTRAINT "proposal_screen_screen_fk" FOREIGN KEY ("organization_id","screen_id") REFERENCES "public"."screen"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal" ADD CONSTRAINT "proposal_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal" ADD CONSTRAINT "proposal_author_user_id_user_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal" ADD CONSTRAINT "proposal_decided_by_user_id_user_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal" ADD CONSTRAINT "proposal_board_fk" FOREIGN KEY ("organization_id","board_id") REFERENCES "public"."board"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proposal" ADD CONSTRAINT "proposal_screen_fk" FOREIGN KEY ("organization_id","screen_id") REFERENCES "public"."screen"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "proposal_screen_proposal_idx" ON "proposal_screen" USING btree ("organization_id","proposal_id");--> statement-breakpoint
CREATE INDEX "proposal_screen_screen_idx" ON "proposal_screen" USING btree ("organization_id","screen_id");--> statement-breakpoint
CREATE INDEX "proposal_screen_base_key_idx" ON "proposal_screen" USING btree ("base_key");--> statement-breakpoint
CREATE INDEX "proposal_screen_file_key_idx" ON "proposal_screen" USING btree ("file_key");--> statement-breakpoint
CREATE INDEX "proposal_screen_before_key_idx" ON "proposal_screen" USING btree ("before_key");--> statement-breakpoint
CREATE INDEX "proposal_organization_board_idx" ON "proposal" USING btree ("organization_id","board_id");--> statement-breakpoint
CREATE UNIQUE INDEX "proposal_screen_letter_idx" ON "proposal" USING btree ("organization_id","screen_id","letter");--> statement-breakpoint
CREATE UNIQUE INDEX "proposal_section_letter_idx" ON "proposal" USING btree ("organization_id","section_id","letter");--> statement-breakpoint
CREATE INDEX "proposal_author_idx" ON "proposal" USING btree ("author_user_id");--> statement-breakpoint
CREATE INDEX "proposal_decided_by_idx" ON "proposal" USING btree ("decided_by_user_id");