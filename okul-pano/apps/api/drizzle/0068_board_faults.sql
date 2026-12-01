CREATE TABLE IF NOT EXISTS "board_faults" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE cascade,
  "board_id" uuid NOT NULL REFERENCES "boards"("id") ON DELETE cascade,
  "category" text NOT NULL,
  "note" text,
  "reported_by" uuid REFERENCES "users"("id") ON DELETE set null,
  "resolved_at" timestamp with time zone,
  "resolved_by" uuid REFERENCES "users"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "board_faults_school_idx" ON "board_faults" ("school_id","created_at");
