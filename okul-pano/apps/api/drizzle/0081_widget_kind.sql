ALTER TABLE "widget_tokens" ADD COLUMN IF NOT EXISTS "kind" text DEFAULT 'status' NOT NULL;
