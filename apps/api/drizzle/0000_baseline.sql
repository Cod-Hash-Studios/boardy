CREATE TYPE "public"."share_access" AS ENUM('view', 'comment', 'edit');--> statement-breakpoint
CREATE TYPE "public"."agent_capability" AS ENUM('write_screens', 'arrange', 'manage', 'comment', 'delete', 'invite');--> statement-breakpoint
CREATE TYPE "public"."agent_link_kind" AS ENUM('folder', 'connector');--> statement-breakpoint
CREATE TYPE "public"."ai_capability" AS ENUM('text', 'structured', 'choice', 'transcription');--> statement-breakpoint
CREATE TYPE "public"."ai_failure" AS ENUM('timeout', 'throttled', 'refused', 'unavailable', 'oversized', 'malformed', 'off_schema', 'failed');--> statement-breakpoint
CREATE TYPE "public"."ai_outcome" AS ENUM('answered', 'declined', 'refused', 'failed');--> statement-breakpoint
CREATE TYPE "public"."ai_proposal_status" AS ENUM('requested', 'proposed', 'declined', 'refused', 'failed', 'accepted', 'edited', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."ai_refusal" AS ENUM('personal_data', 'too_large', 'over_budget');--> statement-breakpoint
CREATE TYPE "public"."ai_run_status" AS ENUM('submitting', 'running', 'settled');--> statement-breakpoint
CREATE TYPE "public"."ai_unit" AS ENUM('tokens', 'audio_seconds');--> statement-breakpoint
CREATE TYPE "public"."ai_vendor" AS ENUM('openai-compatible', 'assemblyai', 'dev');--> statement-breakpoint
CREATE TYPE "public"."archived_kind" AS ENUM('project', 'board', 'page', 'zone', 'section', 'screen');--> statement-breakpoint
CREATE TYPE "public"."audit_actor_kind" AS ENUM('person', 'operator', 'job', 'agent');--> statement-breakpoint
CREATE TYPE "public"."board_node_kind" AS ENUM('zone', 'section', 'object');--> statement-breakpoint
CREATE TYPE "public"."broadcast_cancel_reason" AS ENUM('admin', 'segment_gone');--> statement-breakpoint
CREATE TYPE "public"."broadcast_status" AS ENUM('draft', 'scheduled', 'sending', 'sent', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."broadcast_target_kind" AS ENUM('everyone', 'organization', 'person', 'segment');--> statement-breakpoint
CREATE TYPE "public"."device_platform" AS ENUM('ios', 'android', 'web');--> statement-breakpoint
CREATE TYPE "public"."notification_channel" AS ENUM('in_app', 'push', 'email');--> statement-breakpoint
CREATE TYPE "public"."notification_delivery_status" AS ENUM('pending', 'sent', 'delivered', 'opened', 'failed', 'skipped');--> statement-breakpoint
CREATE TYPE "public"."screen_export_failure" AS ENUM('too_large', 'error');--> statement-breakpoint
CREATE TYPE "public"."screen_export_kind" AS ENUM('png', 'pdf', 'archive');--> statement-breakpoint
CREATE TYPE "public"."screen_export_status" AS ENUM('pending', 'ready', 'failed');--> statement-breakpoint
CREATE TYPE "public"."stats_platform" AS ENUM('web', 'mobile');--> statement-breakpoint
CREATE TYPE "public"."board_version_kind" AS ENUM('pass', 'pause', 'named', 'restore');--> statement-breakpoint
CREATE TABLE "share" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"board_id" uuid,
	"member_id" uuid,
	"pending_email" text,
	"access" "share_access" NOT NULL,
	"shared_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "share_one_holder" CHECK (("share"."member_id" is null) <> ("share"."pending_email" is null)),
	CONSTRAINT "share_pending_email_lower" CHECK ("share"."pending_email" = lower("share"."pending_email"))
);
--> statement-breakpoint
CREATE TABLE "agent_grant" (
	"code_hash" text PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"agent_link_id" uuid NOT NULL,
	"client_hash" text NOT NULL,
	"redirect_uri" text NOT NULL,
	"code_challenge" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_link_scope" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"agent_link_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"board_id" uuid
);
--> statement-breakpoint
CREATE TABLE "agent_link" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"member_id" uuid,
	"kind" "agent_link_kind" NOT NULL,
	"name" text NOT NULL,
	"secret_hash" text NOT NULL,
	"capabilities" "agent_capability"[] NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"actor_user_id" uuid,
	"job" text,
	"task" text NOT NULL,
	"capability" "ai_capability" NOT NULL,
	"vendor" "ai_vendor",
	"host" text,
	"model_asked" text,
	"policy_version" integer NOT NULL,
	"prompt_version" integer NOT NULL,
	"unit" "ai_unit" NOT NULL,
	"currency" text NOT NULL,
	"price_version" text,
	"trace_id" text,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"model_answered" text,
	"outcome" "ai_outcome" NOT NULL,
	"refusal" "ai_refusal",
	"failure" "ai_failure",
	"declined" text,
	"units_in" bigint DEFAULT 0 NOT NULL,
	"units_out" bigint DEFAULT 0 NOT NULL,
	"cost_micros" bigint DEFAULT 0 NOT NULL,
	"latency_ms" integer,
	"output_hash" text,
	CONSTRAINT "ai_actions_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "ai_actions_outcome_columns" CHECK (coalesce(("ai_actions"."outcome"::text = 'answered' and "ai_actions"."refusal" is null and "ai_actions"."failure" is null and "ai_actions"."declined" is null and "ai_actions"."vendor" is not null and "ai_actions"."model_answered" is not null)
        or ("ai_actions"."outcome"::text = 'declined' and "ai_actions"."refusal" is null and "ai_actions"."failure" is null and "ai_actions"."declined" is not null and "ai_actions"."vendor" is not null)
        or ("ai_actions"."outcome"::text = 'refused' and "ai_actions"."refusal" is not null and "ai_actions"."failure" is null and "ai_actions"."declined" is null and "ai_actions"."units_in" = 0 and "ai_actions"."units_out" = 0 and "ai_actions"."cost_micros" = 0 and "ai_actions"."latency_ms" is null)
        or ("ai_actions"."outcome"::text = 'failed' and "ai_actions"."failure" is not null and "ai_actions"."refusal" is null and "ai_actions"."declined" is null and "ai_actions"."vendor" is not null), false)),
	CONSTRAINT "ai_actions_amounts" CHECK ("ai_actions"."units_in" >= 0 and "ai_actions"."units_out" >= 0 and "ai_actions"."cost_micros" >= 0 and coalesce("ai_actions"."latency_ms" >= 0, true)),
	CONSTRAINT "ai_actions_priced" CHECK ("ai_actions"."cost_micros" = 0 or "ai_actions"."price_version" is not null),
	CONSTRAINT "ai_actions_currency" CHECK ("ai_actions"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
CREATE TABLE "ai_budgets" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"monthly_limit_micros" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_budgets_limit" CHECK (coalesce("ai_budgets"."monthly_limit_micros" >= 0, true))
);
--> statement-breakpoint
CREATE TABLE "ai_proposals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"task" text NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"subject_revision" integer,
	"requested_by" uuid,
	"status" "ai_proposal_status" DEFAULT 'requested' NOT NULL,
	"prompt_version" integer,
	"policy_version" integer,
	"action_key" text,
	"values" jsonb,
	"reason" text,
	"applied_fields" text[],
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"position" bigint GENERATED ALWAYS AS IDENTITY (sequence name "ai_proposals_position_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	CONSTRAINT "ai_proposals_subject_revision" CHECK ("ai_proposals"."status"::text in ('requested', 'failed') or "ai_proposals"."subject_revision" is not null),
	CONSTRAINT "ai_proposals_status_columns" CHECK (coalesce(("ai_proposals"."status"::text = 'requested' and "ai_proposals"."values" is null and "ai_proposals"."reason" is null and "ai_proposals"."decided_at" is null)
        or ("ai_proposals"."status"::text = 'proposed' and "ai_proposals"."values" is not null and "ai_proposals"."prompt_version" is not null and "ai_proposals"."reason" is null and "ai_proposals"."decided_at" is null)
        or ("ai_proposals"."status"::text in ('declined', 'refused', 'failed') and "ai_proposals"."reason" is not null and "ai_proposals"."values" is null and "ai_proposals"."decided_at" is null)
        or ("ai_proposals"."status"::text in ('accepted', 'edited') and "ai_proposals"."values" is not null and "ai_proposals"."applied_fields" is not null and "ai_proposals"."decided_at" is not null)
        or ("ai_proposals"."status"::text = 'rejected' and "ai_proposals"."values" is not null and "ai_proposals"."applied_fields" is null and "ai_proposals"."decided_at" is not null), false))
);
--> statement-breakpoint
CREATE TABLE "ai_reservations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"actor_user_id" uuid,
	"job" text,
	"task" text NOT NULL,
	"capability" "ai_capability" NOT NULL,
	"vendor" "ai_vendor",
	"host" text,
	"model_asked" text,
	"policy_version" integer NOT NULL,
	"prompt_version" integer NOT NULL,
	"unit" "ai_unit" NOT NULL,
	"currency" text NOT NULL,
	"price_version" text,
	"trace_id" text,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"amount_micros" bigint NOT NULL,
	"in_micros_per_million" bigint,
	"out_micros_per_million" bigint,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "ai_reservations_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "ai_reservations_amount" CHECK ("ai_reservations"."amount_micros" >= 0),
	CONSTRAINT "ai_reservations_rates" CHECK (("ai_reservations"."in_micros_per_million" is null) = ("ai_reservations"."price_version" is null) and ("ai_reservations"."out_micros_per_million" is null) = ("ai_reservations"."price_version" is null) and coalesce("ai_reservations"."in_micros_per_million" >= 0 and "ai_reservations"."out_micros_per_million" >= 0, true)),
	CONSTRAINT "ai_reservations_currency" CHECK ("ai_reservations"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
CREATE TABLE "ai_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"task" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"vendor" "ai_vendor" NOT NULL,
	"endpoint" text NOT NULL,
	"model" text NOT NULL,
	"status" "ai_run_status" DEFAULT 'submitting' NOT NULL,
	"vendor_job_id" text,
	"idempotency_key" text NOT NULL,
	"run_seconds" integer NOT NULL,
	"deadline_at" timestamp with time zone NOT NULL,
	"next_check_at" timestamp with time zone NOT NULL,
	"lease_until" timestamp with time zone,
	"discarded_at" timestamp with time zone,
	"settled_at" timestamp with time zone,
	"discard_abandoned_at" timestamp with time zone,
	"checks" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_runs_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "ai_runs_status_columns" CHECK ("ai_runs"."status"::text <> 'running' or "ai_runs"."vendor_job_id" is not null),
	CONSTRAINT "ai_runs_deadline" CHECK (case "ai_runs"."status"::text
        when 'submitting' then "ai_runs"."deadline_at" <= "ai_runs"."created_at" + make_interval(secs => "ai_runs"."run_seconds")
        when 'running' then "ai_runs"."deadline_at" = "ai_runs"."created_at" + make_interval(secs => "ai_runs"."run_seconds")
        else true end),
	CONSTRAINT "ai_runs_settled" CHECK (("ai_runs"."status"::text = 'settled') = ("ai_runs"."settled_at" is not null)
        and ("ai_runs"."discarded_at" is null or "ai_runs"."status"::text = 'settled')
        and ("ai_runs"."discarded_at" is null or "ai_runs"."discard_abandoned_at" is null)),
	CONSTRAINT "ai_runs_checks" CHECK ("ai_runs"."checks" >= 0 and "ai_runs"."run_seconds" > 0)
);
--> statement-breakpoint
CREATE TABLE "archive_entry" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"kind" "archived_kind" NOT NULL,
	"subject_id" uuid NOT NULL,
	"label" text NOT NULL,
	"place_kind" text,
	"place_name" text,
	"holds" integer,
	"within" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"deleted_by_user_id" uuid,
	"deleted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"purge_after" timestamp with time zone NOT NULL,
	"position" bigint GENERATED ALWAYS AS IDENTITY (sequence name "archive_entry_position_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1)
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"actor_kind" "audit_actor_kind",
	"actor_id" uuid,
	"actor_label" text,
	"actor_job" text,
	"actor_agent_link_id" uuid,
	"impersonated_by" uuid,
	"impersonated" boolean DEFAULT false NOT NULL,
	"action" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" uuid,
	"metadata" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"position" bigint GENERATED ALWAYS AS IDENTITY (sequence name "audit_log_position_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	CONSTRAINT "audit_log_actor_columns" CHECK (coalesce(("audit_log"."actor_kind" is null and "audit_log"."actor_id" is null and "audit_log"."actor_label" is null and "audit_log"."actor_job" is null and "audit_log"."impersonated_by" is null)
        or ("audit_log"."actor_kind" = 'job' and "audit_log"."actor_job" is not null and "audit_log"."actor_id" is null and "audit_log"."actor_label" is null and "audit_log"."impersonated_by" is null and "audit_log"."actor_agent_link_id" is null)
        or ("audit_log"."actor_kind" in ('person', 'operator') and "audit_log"."actor_job" is null and "audit_log"."actor_agent_link_id" is null)
        or ("audit_log"."actor_kind" = 'agent' and "audit_log"."actor_job" is null and "audit_log"."actor_agent_link_id" is not null and "audit_log"."impersonated_by" is null), false)),
	CONSTRAINT "audit_log_actor_job_known" CHECK ("audit_log"."actor_job" in ('cleanup'))
);
--> statement-breakpoint
CREATE TABLE "board_node" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"page_id" uuid NOT NULL,
	"kind" "board_node_kind" NOT NULL,
	"parent_id" uuid,
	"depth" integer NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"x" double precision NOT NULL,
	"y" double precision NOT NULL,
	"w" double precision NOT NULL,
	"h" double precision NOT NULL,
	"object" jsonb,
	"color" text,
	"archived_at" timestamp with time zone,
	"revision" integer DEFAULT 1 NOT NULL,
	"place_changed_in" integer DEFAULT 0 NOT NULL,
	"look_changed_in" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "board_node_depth" CHECK ("board_node"."depth" between 0 and 4),
	CONSTRAINT "board_node_color_hex" CHECK ("board_node"."color" ~ '^#[0-9a-f]{6}$'),
	CONSTRAINT "board_node_shape" CHECK (case "board_node"."kind"
        when 'zone' then "board_node"."parent_id" is null and "board_node"."depth" = 0 and "board_node"."object" is null
        when 'section' then "board_node"."depth" >= 1 and "board_node"."object" is null
        else "board_node"."parent_id" is null and "board_node"."depth" = 0 and "board_node"."object" is not null and "board_node"."archived_at" is null
      end)
);
--> statement-breakpoint
CREATE TABLE "board_page" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"board_id" uuid NOT NULL,
	"name" text NOT NULL,
	"position" integer NOT NULL,
	"archived_at" timestamp with time zone,
	"revision" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "board" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"archived_at" timestamp with time zone,
	"last_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_hand_change_at" timestamp with time zone,
	"open_pass_link_id" uuid,
	"open_pass_agent" text,
	"open_pass_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"background" text,
	"public_token" text,
	CONSTRAINT "board_background_hex" CHECK ("board"."background" ~ '^#[0-9a-f]{6}$'),
	CONSTRAINT "board_open_pass_whole" CHECK (("board"."open_pass_link_id" is null) = ("board"."open_pass_at" is null) and ("board"."open_pass_link_id" is null) = ("board"."open_pass_agent" is null))
);
--> statement-breakpoint
CREATE TABLE "broadcasts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" bigint GENERATED ALWAYS AS IDENTITY (sequence name "broadcasts_position_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"status" "broadcast_status" DEFAULT 'draft' NOT NULL,
	"copy" jsonb NOT NULL,
	"link" text,
	"channels" text[] NOT NULL,
	"target_kind" "broadcast_target_kind" NOT NULL,
	"target_organization_id" uuid,
	"target_user_id" uuid,
	"target_segment" text,
	"target_platforms" text[] NOT NULL,
	"target_locales" text[] NOT NULL,
	"send_at" timestamp with time zone,
	"fanout_cursor" uuid,
	"totals" jsonb,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"scheduled_by" uuid,
	"scheduled_at" timestamp with time zone,
	"cancelled_by" uuid,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" "broadcast_cancel_reason",
	"sent_at" timestamp with time zone,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "broadcasts_target" CHECK (("broadcasts"."target_kind" = 'segment') = ("broadcasts"."target_segment" is not null)),
	CONSTRAINT "broadcasts_lists" CHECK ("broadcasts"."channels" <@ array['in_app', 'push', 'email']::text[] and "broadcasts"."target_platforms" <@ array['ios', 'android', 'web']::text[] and "broadcasts"."target_locales" <@ array['fr', 'en']::text[]),
	CONSTRAINT "broadcasts_cancelled" CHECK (("broadcasts"."status" = 'cancelled') = ("broadcasts"."cancel_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "comment_thread" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"board_id" uuid NOT NULL,
	"screen_id" uuid NOT NULL,
	"x" double precision NOT NULL,
	"y" double precision NOT NULL,
	"created_by_user_id" uuid,
	"resolved_at" timestamp with time zone,
	"handed_to_agent_link_id" uuid,
	"handed_by_user_id" uuid,
	"handled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "comment_thread_place" CHECK ("comment_thread"."x" >= 0 and "comment_thread"."x" <= 1 and "comment_thread"."y" >= 0 and "comment_thread"."y" <= 1)
);
--> statement-breakpoint
CREATE TABLE "comment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"thread_id" uuid NOT NULL,
	"author_user_id" uuid,
	"author_agent_link_id" uuid,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "idempotency_key" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid,
	"user_id" uuid NOT NULL,
	"operation" text NOT NULL,
	"agent_link_id" uuid,
	"key" text NOT NULL,
	"fingerprint" text NOT NULL,
	"status" integer NOT NULL,
	"response" jsonb NOT NULL,
	"headers" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "idempotency_key_scope_key" UNIQUE NULLS NOT DISTINCT("organization_id","user_id","agent_link_id","operation","key")
);
--> statement-breakpoint
CREATE TABLE "live_context" (
	"connection" text PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"board_id" uuid NOT NULL,
	"page_id" uuid NOT NULL,
	"selection" jsonb NOT NULL,
	"view" jsonb NOT NULL,
	"refreshed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"installation_id" uuid NOT NULL,
	"session_id" uuid,
	"fid" text NOT NULL,
	"platform" "device_platform" NOT NULL,
	"app_version" text,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notification_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"notification_id" uuid NOT NULL,
	"channel" "notification_channel" NOT NULL,
	"device_id" uuid,
	"platform" "device_platform",
	"priority" smallint NOT NULL,
	"status" "notification_delivery_status" NOT NULL,
	"reason" text,
	"provider_ref" text,
	"due_at" timestamp with time zone DEFAULT now() NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"lease_until" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"opened_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notification_email_events" (
	"id" text PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notification_preferences" (
	"user_id" uuid NOT NULL,
	"type" text NOT NULL,
	"channel" "notification_channel" NOT NULL,
	"enabled" boolean NOT NULL,
	CONSTRAINT "notification_preferences_user_id_type_channel_pk" PRIMARY KEY("user_id","type","channel")
);
--> statement-breakpoint
CREATE TABLE "notification_settings" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"time_zone" text,
	"quiet_from" smallint,
	"quiet_to" smallint,
	"revision" integer DEFAULT 1 NOT NULL,
	"stopped_email" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notification_settings_quiet_hours" CHECK (("notification_settings"."quiet_from" is null and "notification_settings"."quiet_to" is null) or ("notification_settings"."quiet_from" between 0 and 1439 and "notification_settings"."quiet_to" between 0 and 1439 and "notification_settings"."quiet_from" <> "notification_settings"."quiet_to"))
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" bigint GENERATED ALWAYS AS IDENTITY (sequence name "notifications_position_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"user_id" uuid NOT NULL,
	"organization_id" uuid,
	"type" text NOT NULL,
	"params" jsonb NOT NULL,
	"dedupe_key" text,
	"broadcast_id" uuid,
	"in_inbox" boolean NOT NULL,
	"ignores_choices" boolean DEFAULT false NOT NULL,
	"planned_at" timestamp with time zone,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"logo_color" text NOT NULL,
	"logo_image" text,
	"created_by_user_id" uuid,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "project_logo_color_hex" CHECK ("project"."logo_color" ~ '^#[0-9a-f]{6}$')
);
--> statement-breakpoint
CREATE TABLE "throttle" (
	"key" text PRIMARY KEY NOT NULL,
	"count" integer NOT NULL,
	"window_start" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "throttle_bucket" (
	"key" text PRIMARY KEY NOT NULL,
	"tokens" real NOT NULL,
	"refilled_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "board_file" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"board_id" uuid NOT NULL,
	"file_key" text NOT NULL,
	"media_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"placed" boolean DEFAULT false NOT NULL,
	"unused_since" timestamp with time zone DEFAULT now(),
	"held_by" uuid
);
--> statement-breakpoint
CREATE TABLE "board_preview" (
	"board_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"image_key" text NOT NULL,
	"drawn_at" timestamp with time zone DEFAULT now() NOT NULL,
	"captured_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "screen_asset" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"file_key" text NOT NULL,
	"file_sha256" text NOT NULL,
	"media_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"written_at" timestamp with time zone DEFAULT now() NOT NULL,
	"held_by" uuid,
	"revision" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "screen_export" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"board_id" uuid NOT NULL,
	"requested_by" uuid NOT NULL,
	"kind" "screen_export_kind" NOT NULL,
	"request" jsonb NOT NULL,
	"status" "screen_export_status" DEFAULT 'pending' NOT NULL,
	"failure" "screen_export_failure",
	"file_key" text,
	"media_type" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"revision" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "screen_file_ref" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"file_key" text NOT NULL,
	"screen_id" uuid,
	"version_id" uuid,
	"size_bytes" bigint NOT NULL,
	CONSTRAINT "screen_file_ref_holder" CHECK (("screen_file_ref"."screen_id" is null) <> ("screen_file_ref"."version_id" is null))
);
--> statement-breakpoint
CREATE TABLE "screen_part" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"board_id" uuid NOT NULL,
	"path" text NOT NULL,
	"file_key" text NOT NULL,
	"file_sha256" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"written_by_agent_link_id" uuid,
	"written_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	"held_by" uuid,
	"revision" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "screen" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"board_id" uuid NOT NULL,
	"page_id" uuid NOT NULL,
	"parent_node_id" uuid,
	"title" text NOT NULL,
	"path" text NOT NULL,
	"file_key" text NOT NULL,
	"file_sha256" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"parts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"image_key" text,
	"image_large_key" text,
	"image_drawn_at" timestamp with time zone,
	"content_revision" integer DEFAULT 1 NOT NULL,
	"image_revision" integer,
	"image_w" double precision,
	"image_h" double precision,
	"image_claimed_by" uuid,
	"image_claimed_until" timestamp with time zone,
	"x" double precision NOT NULL,
	"y" double precision NOT NULL,
	"w" double precision NOT NULL,
	"h" double precision NOT NULL,
	"frame_h" double precision DEFAULT 844 NOT NULL,
	"viewport_sized" boolean DEFAULT false NOT NULL,
	"drawn_warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"written_by_agent_link_id" uuid,
	"written_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	"held_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"place_changed_in" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "screen_size" CHECK ("screen"."w" > 0 and "screen"."h" > 0 and "screen"."size_bytes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "section_image" (
	"node_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"board_id" uuid NOT NULL,
	"image_key" text NOT NULL,
	"digest" text NOT NULL,
	"width" integer NOT NULL,
	"drawn_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "variables_sheet" (
	"project_id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"file_key" text NOT NULL,
	"file_sha256" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"held_by" uuid,
	"revision" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stats_activity_days" (
	"person_id" uuid NOT NULL,
	"day" date NOT NULL,
	"platform" "stats_platform" NOT NULL,
	CONSTRAINT "stats_activity_days_person_id_day_platform_pk" PRIMARY KEY("person_id","day","platform")
);
--> statement-breakpoint
CREATE TABLE "stats_daily" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"day" date NOT NULL,
	"pattern" text NOT NULL,
	"entry" text NOT NULL,
	"referrer_host" text,
	"utm_source" text,
	"utm_medium" text,
	"utm_campaign" text,
	"platform" "stats_platform" NOT NULL,
	"stage" text,
	"visitors" integer NOT NULL,
	"views" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stats_raw_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" bigint GENERATED ALWAYS AS IDENTITY (sequence name "stats_raw_events_position_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"day" date NOT NULL,
	"visitor" text NOT NULL,
	"source" text NOT NULL,
	"platform" "stats_platform" NOT NULL,
	"pattern" text NOT NULL,
	"entry" text NOT NULL,
	"referrer_host" text,
	"utm_source" text,
	"utm_medium" text,
	"utm_campaign" text,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stats_raw_views" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"position" bigint GENERATED ALWAYS AS IDENTITY (sequence name "stats_raw_views_position_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"day" date NOT NULL,
	"visitor" text NOT NULL,
	"source" text NOT NULL,
	"platform" "stats_platform" NOT NULL,
	"pattern" text NOT NULL,
	"entry" text NOT NULL,
	"referrer_host" text,
	"utm_source" text,
	"utm_medium" text,
	"utm_campaign" text
);
--> statement-breakpoint
CREATE TABLE "stats_salts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"day" date NOT NULL,
	"salt" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "stored_objects" (
	"key" text PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"bytes" bigint NOT NULL,
	"sha256" text NOT NULL,
	"media_type" text NOT NULL,
	"stored_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sweep_attempts" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "stored_objects_amounts" CHECK ("stored_objects"."bytes" >= 0 and "stored_objects"."sweep_attempts" >= 0)
);
--> statement-breakpoint
CREATE TABLE "board_version_erasure" (
	"organization_id" uuid NOT NULL,
	"board_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"erased_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "board_version_erasure_board_id_subject_id_pk" PRIMARY KEY("board_id","subject_id")
);
--> statement-breakpoint
CREATE TABLE "board_version" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"board_id" uuid NOT NULL,
	"kind" "board_version_kind" NOT NULL,
	"name" text,
	"made_by_user_id" uuid,
	"agent_link_id" uuid,
	"agent_name" text,
	"snapshot" jsonb NOT NULL,
	"screens_changed" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "account" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" uuid NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invitation" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"email" text NOT NULL,
	"role" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"inviter_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "member" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text DEFAULT 'viewer' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "organization" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"logo" text,
	"metadata" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"purge_failed_at" timestamp with time zone,
	"revision" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"token" text NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" uuid NOT NULL,
	"active_organization_id" uuid,
	"impersonated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"role" text DEFAULT 'user' NOT NULL,
	"banned" boolean DEFAULT false NOT NULL,
	"ban_reason" text,
	"ban_expires" timestamp with time zone,
	"locale" text DEFAULT 'en' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"is_anonymous" boolean DEFAULT false NOT NULL,
	"is_review_account" boolean DEFAULT false NOT NULL,
	"onboarded_at" timestamp with time zone,
	"last_organization_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_role_valid" CHECK ("user"."role" ~ '^(user|admin)(,(user|admin))*$')
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "share_member_project_key" ON "share" USING btree ("member_id","project_id") WHERE "share"."board_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "share_member_board_key" ON "share" USING btree ("member_id","board_id") WHERE "share"."board_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "share_pending_project_key" ON "share" USING btree ("organization_id","pending_email","project_id") WHERE "share"."board_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "share_pending_board_key" ON "share" USING btree ("organization_id","pending_email","board_id") WHERE "share"."board_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_link_secret_hash_key" ON "agent_link" USING btree ("secret_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_link_organization_id_id_idx" ON "agent_link" USING btree ("organization_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_proposals_in_flight_idx" ON "ai_proposals" USING btree ("subject_type","subject_id","task") WHERE "ai_proposals"."status" = 'requested';--> statement-breakpoint
CREATE UNIQUE INDEX "ai_runs_task_subject_idx" ON "ai_runs" USING btree ("task","subject_id");--> statement-breakpoint
CREATE UNIQUE INDEX "archive_entry_subject_key" ON "archive_entry" USING btree ("kind","subject_id");--> statement-breakpoint
CREATE UNIQUE INDEX "board_node_organization_id_id_idx" ON "board_node" USING btree ("organization_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "board_page_organization_id_id_idx" ON "board_page" USING btree ("organization_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "board_organization_id_id_idx" ON "board" USING btree ("organization_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "board_public_token_idx" ON "board" USING btree ("public_token");--> statement-breakpoint
CREATE UNIQUE INDEX "comment_thread_organization_id_id_idx" ON "comment_thread" USING btree ("organization_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "devices_user_id_installation_id_idx" ON "devices" USING btree ("user_id","installation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "devices_fid_idx" ON "devices" USING btree ("fid");--> statement-breakpoint
CREATE UNIQUE INDEX "notification_deliveries_one_per_device_idx" ON "notification_deliveries" USING btree ("notification_id","channel","device_id");--> statement-breakpoint
CREATE UNIQUE INDEX "notification_deliveries_one_per_channel_idx" ON "notification_deliveries" USING btree ("notification_id","channel") WHERE "notification_deliveries"."channel" <> 'push';--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_user_id_type_dedupe_key_idx" ON "notifications" USING btree ("user_id","type","dedupe_key");--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_broadcast_id_user_id_idx" ON "notifications" USING btree ("broadcast_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_organization_id_id_idx" ON "project" USING btree ("organization_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "board_file_file_key_idx" ON "board_file" USING btree ("file_key");--> statement-breakpoint
CREATE UNIQUE INDEX "screen_asset_project_name_idx" ON "screen_asset" USING btree ("project_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "screen_part_organization_id_id_idx" ON "screen_part" USING btree ("organization_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "screen_part_board_path_idx" ON "screen_part" USING btree ("board_id","path");--> statement-breakpoint
CREATE UNIQUE INDEX "screen_organization_id_id_idx" ON "screen" USING btree ("organization_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "screen_board_path_idx" ON "screen" USING btree ("board_id","path") WHERE "screen"."archived_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "stats_salts_day_idx" ON "stats_salts" USING btree ("day");--> statement-breakpoint
CREATE UNIQUE INDEX "board_version_organization_id_id_idx" ON "board_version" USING btree ("organization_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "account_provider_account_idx" ON "account" USING btree ("provider_id","account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "invitation_pending_email_idx" ON "invitation" USING btree ("organization_id",lower("email")) WHERE "invitation"."status" = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX "member_organization_user_idx" ON "member" USING btree ("organization_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "organization_slug_idx" ON "organization" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "user_email_lower_idx" ON "user" USING btree (lower("email"));--> statement-breakpoint
CREATE UNIQUE INDEX "user_email_idx" ON "user" USING btree ("email");--> statement-breakpoint
ALTER TABLE "share" ADD CONSTRAINT "share_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share" ADD CONSTRAINT "share_member_id_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."member"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "share" ADD CONSTRAINT "share_shared_by_user_id_user_id_fk" FOREIGN KEY ("shared_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_grant" ADD CONSTRAINT "agent_grant_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_grant" ADD CONSTRAINT "agent_grant_link_fk" FOREIGN KEY ("organization_id","agent_link_id") REFERENCES "public"."agent_link"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_link_scope" ADD CONSTRAINT "agent_link_scope_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_link_scope" ADD CONSTRAINT "agent_link_scope_link_fk" FOREIGN KEY ("organization_id","agent_link_id") REFERENCES "public"."agent_link"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_link_scope" ADD CONSTRAINT "agent_link_scope_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."project"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_link_scope" ADD CONSTRAINT "agent_link_scope_board_fk" FOREIGN KEY ("organization_id","board_id") REFERENCES "public"."board"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_link" ADD CONSTRAINT "agent_link_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_link" ADD CONSTRAINT "agent_link_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_link" ADD CONSTRAINT "agent_link_member_id_member_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."member"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_actions" ADD CONSTRAINT "ai_actions_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_actions" ADD CONSTRAINT "ai_actions_actor_user_id_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_budgets" ADD CONSTRAINT "ai_budgets_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_proposals" ADD CONSTRAINT "ai_proposals_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_proposals" ADD CONSTRAINT "ai_proposals_requested_by_user_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_proposals" ADD CONSTRAINT "ai_proposals_decided_by_user_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_reservations" ADD CONSTRAINT "ai_reservations_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_reservations" ADD CONSTRAINT "ai_reservations_actor_user_id_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "archive_entry" ADD CONSTRAINT "archive_entry_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "archive_entry" ADD CONSTRAINT "archive_entry_deleted_by_user_id_user_id_fk" FOREIGN KEY ("deleted_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_impersonated_by_user_id_fk" FOREIGN KEY ("impersonated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_node" ADD CONSTRAINT "board_node_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_node" ADD CONSTRAINT "board_node_page_fk" FOREIGN KEY ("organization_id","page_id") REFERENCES "public"."board_page"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_node" ADD CONSTRAINT "board_node_parent_fk" FOREIGN KEY ("organization_id","parent_id") REFERENCES "public"."board_node"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_page" ADD CONSTRAINT "board_page_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_page" ADD CONSTRAINT "board_page_board_fk" FOREIGN KEY ("organization_id","board_id") REFERENCES "public"."board"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board" ADD CONSTRAINT "board_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board" ADD CONSTRAINT "board_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."project"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "broadcasts" ADD CONSTRAINT "broadcasts_target_organization_id_organization_id_fk" FOREIGN KEY ("target_organization_id") REFERENCES "public"."organization"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "broadcasts" ADD CONSTRAINT "broadcasts_target_user_id_user_id_fk" FOREIGN KEY ("target_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "broadcasts" ADD CONSTRAINT "broadcasts_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "broadcasts" ADD CONSTRAINT "broadcasts_scheduled_by_user_id_fk" FOREIGN KEY ("scheduled_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "broadcasts" ADD CONSTRAINT "broadcasts_cancelled_by_user_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment_thread" ADD CONSTRAINT "comment_thread_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment_thread" ADD CONSTRAINT "comment_thread_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment_thread" ADD CONSTRAINT "comment_thread_handed_by_user_id_user_id_fk" FOREIGN KEY ("handed_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment_thread" ADD CONSTRAINT "comment_thread_board_fk" FOREIGN KEY ("organization_id","board_id") REFERENCES "public"."board"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment_thread" ADD CONSTRAINT "comment_thread_screen_fk" FOREIGN KEY ("organization_id","screen_id") REFERENCES "public"."screen"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment" ADD CONSTRAINT "comment_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment" ADD CONSTRAINT "comment_author_user_id_user_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comment" ADD CONSTRAINT "comment_thread_fk" FOREIGN KEY ("organization_id","thread_id") REFERENCES "public"."comment_thread"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idempotency_key" ADD CONSTRAINT "idempotency_key_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "idempotency_key" ADD CONSTRAINT "idempotency_key_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "live_context" ADD CONSTRAINT "live_context_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "live_context" ADD CONSTRAINT "live_context_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "live_context" ADD CONSTRAINT "live_context_board_fk" FOREIGN KEY ("organization_id","board_id") REFERENCES "public"."board"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "live_context" ADD CONSTRAINT "live_context_page_fk" FOREIGN KEY ("organization_id","page_id") REFERENCES "public"."board_page"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_session_id_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."session"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_notification_id_notifications_id_fk" FOREIGN KEY ("notification_id") REFERENCES "public"."notifications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_settings" ADD CONSTRAINT "notification_settings_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_file" ADD CONSTRAINT "board_file_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_file" ADD CONSTRAINT "board_file_file_key_stored_objects_key_fk" FOREIGN KEY ("file_key") REFERENCES "public"."stored_objects"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_file" ADD CONSTRAINT "board_file_board_fk" FOREIGN KEY ("organization_id","board_id") REFERENCES "public"."board"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_preview" ADD CONSTRAINT "board_preview_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_preview" ADD CONSTRAINT "board_preview_image_key_stored_objects_key_fk" FOREIGN KEY ("image_key") REFERENCES "public"."stored_objects"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_preview" ADD CONSTRAINT "board_preview_board_fk" FOREIGN KEY ("organization_id","board_id") REFERENCES "public"."board"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screen_asset" ADD CONSTRAINT "screen_asset_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screen_asset" ADD CONSTRAINT "screen_asset_file_key_stored_objects_key_fk" FOREIGN KEY ("file_key") REFERENCES "public"."stored_objects"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screen_asset" ADD CONSTRAINT "screen_asset_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."project"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screen_export" ADD CONSTRAINT "screen_export_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screen_export" ADD CONSTRAINT "screen_export_requested_by_user_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screen_export" ADD CONSTRAINT "screen_export_file_key_stored_objects_key_fk" FOREIGN KEY ("file_key") REFERENCES "public"."stored_objects"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screen_export" ADD CONSTRAINT "screen_export_board_fk" FOREIGN KEY ("organization_id","board_id") REFERENCES "public"."board"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screen_file_ref" ADD CONSTRAINT "screen_file_ref_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screen_file_ref" ADD CONSTRAINT "screen_file_ref_file_key_stored_objects_key_fk" FOREIGN KEY ("file_key") REFERENCES "public"."stored_objects"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screen_file_ref" ADD CONSTRAINT "screen_file_ref_screen_fk" FOREIGN KEY ("organization_id","screen_id") REFERENCES "public"."screen"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screen_part" ADD CONSTRAINT "screen_part_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screen_part" ADD CONSTRAINT "screen_part_file_key_stored_objects_key_fk" FOREIGN KEY ("file_key") REFERENCES "public"."stored_objects"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screen_part" ADD CONSTRAINT "screen_part_board_fk" FOREIGN KEY ("organization_id","board_id") REFERENCES "public"."board"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screen" ADD CONSTRAINT "screen_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screen" ADD CONSTRAINT "screen_file_key_stored_objects_key_fk" FOREIGN KEY ("file_key") REFERENCES "public"."stored_objects"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screen" ADD CONSTRAINT "screen_image_key_stored_objects_key_fk" FOREIGN KEY ("image_key") REFERENCES "public"."stored_objects"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screen" ADD CONSTRAINT "screen_image_large_key_stored_objects_key_fk" FOREIGN KEY ("image_large_key") REFERENCES "public"."stored_objects"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screen" ADD CONSTRAINT "screen_board_fk" FOREIGN KEY ("organization_id","board_id") REFERENCES "public"."board"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screen" ADD CONSTRAINT "screen_page_fk" FOREIGN KEY ("organization_id","page_id") REFERENCES "public"."board_page"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "section_image" ADD CONSTRAINT "section_image_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "section_image" ADD CONSTRAINT "section_image_image_key_stored_objects_key_fk" FOREIGN KEY ("image_key") REFERENCES "public"."stored_objects"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "section_image" ADD CONSTRAINT "section_image_node_fk" FOREIGN KEY ("organization_id","node_id") REFERENCES "public"."board_node"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "section_image" ADD CONSTRAINT "section_image_board_fk" FOREIGN KEY ("organization_id","board_id") REFERENCES "public"."board"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "variables_sheet" ADD CONSTRAINT "variables_sheet_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "variables_sheet" ADD CONSTRAINT "variables_sheet_file_key_stored_objects_key_fk" FOREIGN KEY ("file_key") REFERENCES "public"."stored_objects"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "variables_sheet" ADD CONSTRAINT "variables_sheet_project_fk" FOREIGN KEY ("organization_id","project_id") REFERENCES "public"."project"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stats_activity_days" ADD CONSTRAINT "stats_activity_days_person_id_user_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_version_erasure" ADD CONSTRAINT "board_version_erasure_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_version_erasure" ADD CONSTRAINT "board_version_erasure_board_fk" FOREIGN KEY ("organization_id","board_id") REFERENCES "public"."board"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_version" ADD CONSTRAINT "board_version_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_version" ADD CONSTRAINT "board_version_made_by_user_id_user_id_fk" FOREIGN KEY ("made_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_version" ADD CONSTRAINT "board_version_board_fk" FOREIGN KEY ("organization_id","board_id") REFERENCES "public"."board"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_inviter_id_user_id_fk" FOREIGN KEY ("inviter_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member" ADD CONSTRAINT "member_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member" ADD CONSTRAINT "member_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_active_organization_id_organization_id_fk" FOREIGN KEY ("active_organization_id") REFERENCES "public"."organization"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_impersonated_by_user_id_fk" FOREIGN KEY ("impersonated_by") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_last_organization_id_organization_id_fk" FOREIGN KEY ("last_organization_id") REFERENCES "public"."organization"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "share_organization_member_idx" ON "share" USING btree ("organization_id","member_id");--> statement-breakpoint
CREATE INDEX "share_organization_pending_idx" ON "share" USING btree ("organization_id","pending_email");--> statement-breakpoint
CREATE INDEX "share_organization_project_idx" ON "share" USING btree ("organization_id","project_id");--> statement-breakpoint
CREATE INDEX "share_organization_board_idx" ON "share" USING btree ("organization_id","board_id");--> statement-breakpoint
CREATE INDEX "share_member_id_idx" ON "share" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "share_shared_by_idx" ON "share" USING btree ("shared_by_user_id");--> statement-breakpoint
CREATE INDEX "agent_grant_organization_link_idx" ON "agent_grant" USING btree ("organization_id","agent_link_id");--> statement-breakpoint
CREATE INDEX "agent_grant_expires_idx" ON "agent_grant" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "agent_link_scope_organization_link_idx" ON "agent_link_scope" USING btree ("organization_id","agent_link_id");--> statement-breakpoint
CREATE INDEX "agent_link_scope_organization_project_idx" ON "agent_link_scope" USING btree ("organization_id","project_id");--> statement-breakpoint
CREATE INDEX "agent_link_scope_organization_board_idx" ON "agent_link_scope" USING btree ("organization_id","board_id");--> statement-breakpoint
CREATE INDEX "agent_link_organization_user_revoked_idx" ON "agent_link" USING btree ("organization_id","user_id","revoked_at");--> statement-breakpoint
CREATE INDEX "agent_link_user_id_idx" ON "agent_link" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "agent_link_member_id_idx" ON "agent_link" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "ai_actions_organization_created_at_idx" ON "ai_actions" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "ai_actions_actor_user_id_idx" ON "ai_actions" USING btree ("actor_user_id");--> statement-breakpoint
CREATE INDEX "ai_proposals_subject_created_at_idx" ON "ai_proposals" USING btree ("organization_id","subject_type","subject_id","created_at","position");--> statement-breakpoint
CREATE INDEX "ai_proposals_organization_task_idx" ON "ai_proposals" USING btree ("organization_id","task","prompt_version");--> statement-breakpoint
CREATE INDEX "ai_proposals_created_at_idx" ON "ai_proposals" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "ai_proposals_requested_by_idx" ON "ai_proposals" USING btree ("requested_by");--> statement-breakpoint
CREATE INDEX "ai_proposals_decided_by_idx" ON "ai_proposals" USING btree ("decided_by");--> statement-breakpoint
CREATE INDEX "ai_reservations_organization_expires_at_idx" ON "ai_reservations" USING btree ("organization_id","expires_at");--> statement-breakpoint
CREATE INDEX "ai_reservations_expires_at_idx" ON "ai_reservations" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "ai_reservations_actor_user_id_idx" ON "ai_reservations" USING btree ("actor_user_id");--> statement-breakpoint
CREATE INDEX "ai_runs_organization_created_at_idx" ON "ai_runs" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "ai_runs_running_next_check_at_idx" ON "ai_runs" USING btree ("next_check_at") WHERE "ai_runs"."status" = 'running';--> statement-breakpoint
CREATE INDEX "ai_runs_submitting_deadline_at_idx" ON "ai_runs" USING btree ("deadline_at") WHERE "ai_runs"."status" = 'submitting';--> statement-breakpoint
CREATE INDEX "ai_runs_discard_due_idx" ON "ai_runs" USING btree ("settled_at") WHERE "ai_runs"."status" = 'settled' and "ai_runs"."vendor_job_id" is not null and "ai_runs"."discarded_at" is null and "ai_runs"."discard_abandoned_at" is null;--> statement-breakpoint
CREATE INDEX "ai_runs_settled_at_idx" ON "ai_runs" USING btree ("settled_at") WHERE "ai_runs"."status" = 'settled';--> statement-breakpoint
CREATE INDEX "archive_entry_organization_deleted_idx" ON "archive_entry" USING btree ("organization_id","deleted_at");--> statement-breakpoint
CREATE INDEX "archive_entry_purge_after_idx" ON "archive_entry" USING btree ("purge_after");--> statement-breakpoint
CREATE INDEX "archive_entry_deleted_by_idx" ON "archive_entry" USING btree ("deleted_by_user_id");--> statement-breakpoint
CREATE INDEX "audit_log_organization_created_at_idx" ON "audit_log" USING btree ("organization_id","created_at","position");--> statement-breakpoint
CREATE INDEX "audit_log_actor_id_idx" ON "audit_log" USING btree ("actor_id");--> statement-breakpoint
CREATE INDEX "audit_log_impersonated_by_idx" ON "audit_log" USING btree ("impersonated_by") WHERE "audit_log"."impersonated_by" is not null;--> statement-breakpoint
CREATE INDEX "audit_log_created_at_idx" ON "audit_log" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "audit_log_metadata_email_idx" ON "audit_log" USING btree (("metadata" ->> 'email'));--> statement-breakpoint
CREATE INDEX "board_node_organization_page_idx" ON "board_node" USING btree ("organization_id","page_id");--> statement-breakpoint
CREATE INDEX "board_node_page_archived_idx" ON "board_node" USING btree ("page_id","archived_at");--> statement-breakpoint
CREATE INDEX "board_node_organization_parent_idx" ON "board_node" USING btree ("organization_id","parent_id");--> statement-breakpoint
CREATE INDEX "board_page_organization_board_idx" ON "board_page" USING btree ("organization_id","board_id");--> statement-breakpoint
CREATE INDEX "board_page_board_position_idx" ON "board_page" USING btree ("board_id","position");--> statement-breakpoint
CREATE INDEX "board_organization_project_archived_name_idx" ON "board" USING btree ("organization_id","project_id","archived_at","name");--> statement-breakpoint
CREATE INDEX "board_last_hand_change_idx" ON "board" USING btree ("last_hand_change_at");--> statement-breakpoint
CREATE INDEX "broadcasts_created_at_position_idx" ON "broadcasts" USING btree ("created_at","position");--> statement-breakpoint
CREATE INDEX "broadcasts_due_idx" ON "broadcasts" USING btree ("status","send_at") WHERE "broadcasts"."status" in ('scheduled', 'sending');--> statement-breakpoint
CREATE INDEX "broadcasts_target_organization_id_idx" ON "broadcasts" USING btree ("target_organization_id");--> statement-breakpoint
CREATE INDEX "broadcasts_target_user_id_idx" ON "broadcasts" USING btree ("target_user_id");--> statement-breakpoint
CREATE INDEX "broadcasts_created_by_idx" ON "broadcasts" USING btree ("created_by");--> statement-breakpoint
CREATE INDEX "broadcasts_scheduled_by_idx" ON "broadcasts" USING btree ("scheduled_by");--> statement-breakpoint
CREATE INDEX "broadcasts_cancelled_by_idx" ON "broadcasts" USING btree ("cancelled_by");--> statement-breakpoint
CREATE INDEX "comment_thread_board_resolved_idx" ON "comment_thread" USING btree ("organization_id","board_id","resolved_at");--> statement-breakpoint
CREATE INDEX "comment_thread_organization_screen_idx" ON "comment_thread" USING btree ("organization_id","screen_id");--> statement-breakpoint
CREATE INDEX "comment_thread_handed_idx" ON "comment_thread" USING btree ("handed_to_agent_link_id","handled_at");--> statement-breakpoint
CREATE INDEX "comment_thread_created_by_idx" ON "comment_thread" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "comment_thread_handed_by_idx" ON "comment_thread" USING btree ("handed_by_user_id");--> statement-breakpoint
CREATE INDEX "comment_thread_created_idx" ON "comment" USING btree ("organization_id","thread_id","created_at");--> statement-breakpoint
CREATE INDEX "comment_author_idx" ON "comment" USING btree ("author_user_id");--> statement-breakpoint
CREATE INDEX "idempotency_key_user_id_idx" ON "idempotency_key" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idempotency_key_expires_at_idx" ON "idempotency_key" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "live_context_person_idx" ON "live_context" USING btree ("organization_id","user_id","refreshed_at");--> statement-breakpoint
CREATE INDEX "live_context_refreshed_idx" ON "live_context" USING btree ("refreshed_at");--> statement-breakpoint
CREATE INDEX "live_context_user_idx" ON "live_context" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "live_context_board_idx" ON "live_context" USING btree ("organization_id","board_id");--> statement-breakpoint
CREATE INDEX "live_context_page_idx" ON "live_context" USING btree ("organization_id","page_id");--> statement-breakpoint
CREATE INDEX "devices_session_id_idx" ON "devices" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "devices_last_seen_at_idx" ON "devices" USING btree ("last_seen_at");--> statement-breakpoint
CREATE INDEX "notification_deliveries_notification_id_idx" ON "notification_deliveries" USING btree ("notification_id");--> statement-breakpoint
CREATE INDEX "notification_deliveries_device_id_idx" ON "notification_deliveries" USING btree ("device_id");--> statement-breakpoint
CREATE INDEX "notification_deliveries_pending_idx" ON "notification_deliveries" USING btree ("priority","due_at") WHERE "notification_deliveries"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "notification_deliveries_provider_ref_idx" ON "notification_deliveries" USING btree ("provider_ref") WHERE "notification_deliveries"."provider_ref" is not null;--> statement-breakpoint
CREATE INDEX "notification_email_events_received_at_idx" ON "notification_email_events" USING btree ("received_at");--> statement-breakpoint
CREATE INDEX "notifications_user_id_created_at_position_idx" ON "notifications" USING btree ("user_id","created_at","position");--> statement-breakpoint
CREATE INDEX "notifications_organization_id_idx" ON "notifications" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "notifications_created_at_idx" ON "notifications" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "project_organization_archived_name_idx" ON "project" USING btree ("organization_id","archived_at","name");--> statement-breakpoint
CREATE INDEX "project_created_by_idx" ON "project" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "throttle_window_start_idx" ON "throttle" USING btree ("window_start");--> statement-breakpoint
CREATE INDEX "throttle_bucket_refilled_at_idx" ON "throttle_bucket" USING btree ("refilled_at");--> statement-breakpoint
CREATE INDEX "board_file_organization_board_idx" ON "board_file" USING btree ("organization_id","board_id");--> statement-breakpoint
CREATE INDEX "board_file_board_idx" ON "board_file" USING btree ("board_id");--> statement-breakpoint
CREATE INDEX "board_file_unused_since_idx" ON "board_file" USING btree ("unused_since");--> statement-breakpoint
CREATE INDEX "board_file_held_by_idx" ON "board_file" USING btree ("held_by");--> statement-breakpoint
CREATE INDEX "board_preview_organization_board_idx" ON "board_preview" USING btree ("organization_id","board_id");--> statement-breakpoint
CREATE INDEX "board_preview_image_key_idx" ON "board_preview" USING btree ("image_key");--> statement-breakpoint
CREATE INDEX "screen_asset_organization_project_idx" ON "screen_asset" USING btree ("organization_id","project_id");--> statement-breakpoint
CREATE INDEX "screen_asset_file_key_idx" ON "screen_asset" USING btree ("file_key");--> statement-breakpoint
CREATE INDEX "screen_export_organization_board_idx" ON "screen_export" USING btree ("organization_id","board_id");--> statement-breakpoint
CREATE INDEX "screen_export_requested_by_idx" ON "screen_export" USING btree ("requested_by");--> statement-breakpoint
CREATE INDEX "screen_export_expires_at_idx" ON "screen_export" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "screen_export_created_at_idx" ON "screen_export" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "screen_export_file_key_idx" ON "screen_export" USING btree ("file_key");--> statement-breakpoint
CREATE INDEX "screen_file_ref_file_key_idx" ON "screen_file_ref" USING btree ("file_key");--> statement-breakpoint
CREATE INDEX "screen_file_ref_version_idx" ON "screen_file_ref" USING btree ("version_id");--> statement-breakpoint
CREATE INDEX "screen_file_ref_organization_screen_idx" ON "screen_file_ref" USING btree ("organization_id","screen_id");--> statement-breakpoint
CREATE INDEX "screen_part_organization_board_idx" ON "screen_part" USING btree ("organization_id","board_id");--> statement-breakpoint
CREATE INDEX "screen_part_organization_archived_idx" ON "screen_part" USING btree ("organization_id","archived_at");--> statement-breakpoint
CREATE INDEX "screen_part_file_key_idx" ON "screen_part" USING btree ("file_key");--> statement-breakpoint
CREATE INDEX "screen_part_held_by_idx" ON "screen_part" USING btree ("held_by");--> statement-breakpoint
CREATE INDEX "screen_organization_board_idx" ON "screen" USING btree ("organization_id","board_id");--> statement-breakpoint
CREATE INDEX "screen_organization_page_idx" ON "screen" USING btree ("organization_id","page_id");--> statement-breakpoint
CREATE INDEX "screen_page_archived_idx" ON "screen" USING btree ("page_id","archived_at");--> statement-breakpoint
CREATE INDEX "screen_organization_archived_idx" ON "screen" USING btree ("organization_id","archived_at");--> statement-breakpoint
CREATE INDEX "screen_organization_parent_idx" ON "screen" USING btree ("organization_id","parent_node_id");--> statement-breakpoint
CREATE INDEX "screen_held_by_idx" ON "screen" USING btree ("held_by");--> statement-breakpoint
CREATE INDEX "screen_file_key_idx" ON "screen" USING btree ("file_key");--> statement-breakpoint
CREATE INDEX "screen_image_key_idx" ON "screen" USING btree ("image_key");--> statement-breakpoint
CREATE INDEX "screen_image_large_key_idx" ON "screen" USING btree ("image_large_key");--> statement-breakpoint
CREATE INDEX "section_image_organization_node_idx" ON "section_image" USING btree ("organization_id","node_id");--> statement-breakpoint
CREATE INDEX "section_image_organization_board_idx" ON "section_image" USING btree ("organization_id","board_id");--> statement-breakpoint
CREATE INDEX "section_image_image_key_idx" ON "section_image" USING btree ("image_key");--> statement-breakpoint
CREATE INDEX "variables_sheet_organization_project_idx" ON "variables_sheet" USING btree ("organization_id","project_id");--> statement-breakpoint
CREATE INDEX "variables_sheet_file_key_idx" ON "variables_sheet" USING btree ("file_key");--> statement-breakpoint
CREATE INDEX "stats_activity_days_day_idx" ON "stats_activity_days" USING btree ("day");--> statement-breakpoint
CREATE INDEX "stats_daily_day_idx" ON "stats_daily" USING btree ("day");--> statement-breakpoint
CREATE INDEX "stats_raw_events_day_idx" ON "stats_raw_events" USING btree ("day");--> statement-breakpoint
CREATE INDEX "stats_raw_events_day_part_idx" ON "stats_raw_events" USING btree ("day",left("visitor", 1));--> statement-breakpoint
CREATE INDEX "stats_raw_views_day_source_idx" ON "stats_raw_views" USING btree ("day","source");--> statement-breakpoint
CREATE INDEX "stats_raw_views_day_part_idx" ON "stats_raw_views" USING btree ("day",left("visitor", 1));--> statement-breakpoint
CREATE INDEX "stored_objects_stored_at_key_idx" ON "stored_objects" USING btree ("stored_at","key");--> statement-breakpoint
CREATE INDEX "board_version_erasure_organization_board_idx" ON "board_version_erasure" USING btree ("organization_id","board_id");--> statement-breakpoint
CREATE INDEX "board_version_board_created_idx" ON "board_version" USING btree ("organization_id","board_id","created_at");--> statement-breakpoint
CREATE INDEX "board_version_expires_idx" ON "board_version" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "board_version_made_by_idx" ON "board_version" USING btree ("made_by_user_id");--> statement-breakpoint
CREATE INDEX "account_user_id_idx" ON "account" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "invitation_organization_id_idx" ON "invitation" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "invitation_status_expires_at_idx" ON "invitation" USING btree ("status","expires_at");--> statement-breakpoint
CREATE INDEX "invitation_email_idx" ON "invitation" USING btree ("email");--> statement-breakpoint
CREATE INDEX "invitation_email_lower_idx" ON "invitation" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX "invitation_inviter_id_idx" ON "invitation" USING btree ("inviter_id");--> statement-breakpoint
CREATE INDEX "member_user_id_idx" ON "member" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "organization_deleted_at_idx" ON "organization" USING btree ("deleted_at","id") WHERE "organization"."deleted_at" is not null;--> statement-breakpoint
CREATE INDEX "session_user_id_idx" ON "session" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "session_expires_at_idx" ON "session" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "session_active_organization_id_idx" ON "session" USING btree ("active_organization_id");--> statement-breakpoint
CREATE INDEX "session_impersonated_by_idx" ON "session" USING btree ("impersonated_by") WHERE "session"."impersonated_by" is not null;--> statement-breakpoint
CREATE INDEX "user_admin_idx" ON "user" USING btree ("role") WHERE "user"."role" <> 'user';--> statement-breakpoint
CREATE INDEX "user_last_organization_id_idx" ON "user" USING btree ("last_organization_id");--> statement-breakpoint
CREATE INDEX "user_anonymous_created_at_idx" ON "user" USING btree ("created_at") WHERE "user"."is_anonymous";--> statement-breakpoint
CREATE INDEX "verification_identifier_idx" ON "verification" USING btree ("identifier");--> statement-breakpoint
CREATE INDEX "verification_expires_at_idx" ON "verification" USING btree ("expires_at");