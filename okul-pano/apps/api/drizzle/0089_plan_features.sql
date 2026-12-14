ALTER TABLE "schools" ADD COLUMN IF NOT EXISTS "feature_overrides" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "schools" ADD COLUMN IF NOT EXISTS "requested_plan" text;--> statement-breakpoint
ALTER TABLE "signups" ADD COLUMN IF NOT EXISTS "requested_plan" text;
