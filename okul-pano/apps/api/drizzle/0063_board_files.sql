CREATE TABLE IF NOT EXISTS "board_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE cascade,
	"user_id" uuid REFERENCES "users"("id") ON DELETE set null,
	"name" text NOT NULL,
	"size" integer NOT NULL,
	"content_type" text NOT NULL,
	"data" bytea NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "board_files_school_idx" ON "board_files" ("school_id");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "board_file_targets" (
	"file_id" uuid NOT NULL REFERENCES "board_files"("id") ON DELETE cascade,
	"board_id" uuid NOT NULL REFERENCES "boards"("id") ON DELETE cascade,
	"delivered_at" timestamp with time zone,
	PRIMARY KEY ("file_id", "board_id")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "board_file_targets_board_idx" ON "board_file_targets" ("board_id");
