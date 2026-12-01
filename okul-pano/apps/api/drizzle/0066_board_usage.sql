ALTER TABLE "boards" ADD COLUMN IF NOT EXISTS "volume_max" integer;--> statement-breakpoint
ALTER TABLE "boards" ADD COLUMN IF NOT EXISTS "plan_pos" jsonb;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "board_usage_days" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE cascade,
  "board_id" uuid NOT NULL REFERENCES "boards"("id") ON DELETE cascade,
  "date" text NOT NULL,
  "weekday" integer NOT NULL,
  "periods" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "opens" integer DEFAULT 0 NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "board_usage_days_uniq" ON "board_usage_days" ("board_id","date");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "board_usage_days_school_idx" ON "board_usage_days" ("school_id","date");
