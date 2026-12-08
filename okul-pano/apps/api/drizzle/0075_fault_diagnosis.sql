ALTER TABLE "board_faults" ADD COLUMN IF NOT EXISTS "diagnosis" jsonb;--> statement-breakpoint
ALTER TABLE "board_faults" ADD COLUMN IF NOT EXISTS "diagnosed_at" timestamp with time zone;
