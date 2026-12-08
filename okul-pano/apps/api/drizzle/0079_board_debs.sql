CREATE TABLE IF NOT EXISTS "board_debs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid REFERENCES "schools"("id") ON DELETE cascade,
	"name" text NOT NULL,
	"hint" text,
	"pkg" text,
	"version" text,
	"file_name" text NOT NULL,
	"size" integer NOT NULL,
	"sha256" text NOT NULL,
	"inspection" jsonb,
	"created_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "board_debs_school_idx" ON "board_debs" USING btree ("school_id","created_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "board_deb_chunks" (
	"deb_id" uuid NOT NULL REFERENCES "board_debs"("id") ON DELETE cascade,
	"seq" integer NOT NULL,
	"data" bytea NOT NULL,
	CONSTRAINT "board_deb_chunks_deb_id_seq_pk" PRIMARY KEY("deb_id","seq")
);
