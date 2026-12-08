CREATE TABLE IF NOT EXISTS "board_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE cascade,
	"kind" text NOT NULL,
	"params" jsonb NOT NULL,
	"label" text NOT NULL,
	"floor" text,
	"created_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "board_jobs_school_idx" ON "board_jobs" USING btree ("school_id","created_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "board_job_results" (
	"job_id" uuid NOT NULL REFERENCES "board_jobs"("id") ON DELETE cascade,
	"board_id" uuid NOT NULL REFERENCES "boards"("id") ON DELETE cascade,
	"status" text DEFAULT 'pending' NOT NULL,
	"error" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "board_job_results_job_id_board_id_pk" PRIMARY KEY("job_id","board_id")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "board_job_results_board_idx" ON "board_job_results" USING btree ("board_id","status");
