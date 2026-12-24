ALTER TABLE "sessions" ADD COLUMN IF NOT EXISTS "prev_token_hash" text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sessions_prev_token_idx" ON "sessions" ("prev_token_hash");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "school_issues_photo_idx" ON "school_issues" ("photo_url");
