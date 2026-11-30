CREATE TABLE IF NOT EXISTS "boards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE cascade,
	"name" text NOT NULL,
	"class_group_id" uuid REFERENCES "class_groups"("id") ON DELETE set null,
	"floor" text,
	"break_exempt" boolean DEFAULT false NOT NULL,
	"token_hash" text UNIQUE,
	"secret" text,
	"channel" text DEFAULT 'stable' NOT NULL,
	"unlocked_until" timestamp with time zone,
	"unlocked_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"lesson_end" text,
	"agent_version" text,
	"health" jsonb,
	"last_seen_at" timestamp with time zone,
	"last_ip" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "boards_school_idx" ON "boards" ("school_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "board_pairings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL UNIQUE,
	"poll_secret_hash" text NOT NULL,
	"board_id" uuid REFERENCES "boards"("id") ON DELETE cascade,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "board_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE cascade,
	"board_id" uuid NOT NULL REFERENCES "boards"("id") ON DELETE cascade,
	"user_id" uuid REFERENCES "users"("id") ON DELETE set null,
	"action" text NOT NULL,
	"via" text,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "board_events_board_idx" ON "board_events" ("board_id","created_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "board_nonces" (
	"nonce" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
