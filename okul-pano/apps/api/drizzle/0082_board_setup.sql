ALTER TABLE "boards" ADD COLUMN IF NOT EXISTS "setup" jsonb;--> statement-breakpoint
UPDATE "boards" SET "setup" = jsonb_build_object('legacy', true, 'doneAt', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')) WHERE "setup" IS NULL AND "needs_setup" = false;
