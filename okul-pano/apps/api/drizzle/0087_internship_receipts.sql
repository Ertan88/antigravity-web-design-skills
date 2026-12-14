CREATE TABLE IF NOT EXISTS "internship_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE cascade,
	"student_id" uuid NOT NULL REFERENCES "students"("id") ON DELETE cascade,
	"business_id" uuid REFERENCES "businesses"("id") ON DELETE set null,
	"month" text NOT NULL,
	"content_type" text NOT NULL,
	"size" integer NOT NULL,
	"data" bytea NOT NULL,
	"user_id" uuid REFERENCES "users"("id") ON DELETE set null,
	"user_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "internship_receipts_uq" ON "internship_receipts" ("student_id", "month");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "internship_receipts_school_idx" ON "internship_receipts" ("school_id", "month");
