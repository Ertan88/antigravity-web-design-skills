CREATE TABLE IF NOT EXISTS "board_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE cascade,
	"board_id" uuid NOT NULL REFERENCES "boards"("id") ON DELETE cascade,
	"class_group_id" uuid REFERENCES "class_groups"("id") ON DELETE set null,
	"kind" text NOT NULL,
	"school_no" text,
	"place" text,
	"note" text,
	"sent_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"delivered" boolean DEFAULT false NOT NULL,
	"seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "board_calls_school_idx" ON "board_calls" USING btree ("school_id","created_at");
