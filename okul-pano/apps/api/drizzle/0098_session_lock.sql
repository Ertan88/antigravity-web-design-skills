ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "locked_at" timestamp with time zone;
