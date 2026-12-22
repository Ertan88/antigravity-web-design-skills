CREATE TABLE IF NOT EXISTS "login_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid REFERENCES "users"("id") ON DELETE CASCADE,
  "email_hash" text,
  "result" text NOT NULL,
  "method" text NOT NULL,
  "device" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "login_events_user_idx" ON "login_events" ("user_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "login_events_created_idx" ON "login_events" ("created_at");
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "last_seen_at" timestamp with time zone;
--> statement-breakpoint
UPDATE "users" u SET "last_seen_at" = GREATEST(u."last_login_at", (SELECT max(s."created_at") FROM "sessions" s WHERE s."user_id" = u."id")) WHERE u."last_seen_at" IS NULL;
