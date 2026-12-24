ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "opened_by_school_id" uuid REFERENCES "schools"("id") ON DELETE SET NULL;
--> statement-breakpoint
-- Eski hesaplar: hesap, okula eklendiği anda açıldıysa onu o okul açmıştır. Web kaydıyla kendisi açanlar hariç.
UPDATE "users" u SET "opened_by_school_id" = m."school_id"
FROM (
  SELECT DISTINCT ON ("user_id") "user_id", "school_id", "created_at" FROM "memberships" ORDER BY "user_id", "created_at"
) m
WHERE m."user_id" = u."id" AND u."opened_by_school_id" IS NULL AND NOT u."is_super_admin"
  AND abs(extract(epoch FROM (m."created_at" - u."created_at"))) < 60
  AND NOT EXISTS (SELECT 1 FROM "signups" s WHERE s."email" = u."email" AND s."school_id" = m."school_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "membership_requests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE CASCADE,
  "role" text NOT NULL,
  "permissions" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "teacher_id" uuid REFERENCES "teachers"("id") ON DELETE CASCADE,
  "keep" text,
  "token_hash" text NOT NULL UNIQUE,
  "expires_at" timestamp with time zone NOT NULL,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "membership_requests_user_school_uq" ON "membership_requests" ("user_id", "school_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "owner_changes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "school_id" uuid NOT NULL UNIQUE REFERENCES "schools"("id") ON DELETE CASCADE,
  "email" text NOT NULL,
  "full_name" text NOT NULL,
  "keep" text NOT NULL,
  "token_hash" text NOT NULL UNIQUE,
  "requested_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "effective_at" timestamp with time zone NOT NULL,
  "objected_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
