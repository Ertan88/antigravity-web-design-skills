CREATE TABLE IF NOT EXISTS "lesson_preps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE cascade,
	"user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"class_group_id" uuid NOT NULL REFERENCES "class_groups"("id") ON DELETE cascade,
	"date" date NOT NULL,
	"period_no" integer NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"url" text,
	"file_id" uuid REFERENCES "board_files"("id") ON DELETE cascade,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lesson_preps_user_idx" ON "lesson_preps" USING btree ("user_id","date","period_no");
