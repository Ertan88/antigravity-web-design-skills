ALTER TABLE "boards" ADD COLUMN IF NOT EXISTS "kind" text DEFAULT 'class' NOT NULL;--> statement-breakpoint
ALTER TABLE "boards" ADD COLUMN IF NOT EXISTS "room_class_ids" jsonb;--> statement-breakpoint
ALTER TABLE "boards" ADD COLUMN IF NOT EXISTS "room_subjects" jsonb;--> statement-breakpoint
ALTER TABLE "boards" ADD COLUMN IF NOT EXISTS "needs_setup" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "boards" ADD COLUMN IF NOT EXISTS "remove_requested_at" timestamp with time zone;--> statement-breakpoint
UPDATE "boards" SET "kind" = 'workshop' WHERE "class_group_id" IS NULL;--> statement-breakpoint
ALTER TABLE "announcements" ADD COLUMN IF NOT EXISTS "show_on_screens" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "announcements" ADD COLUMN IF NOT EXISTS "show_on_boards" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "announcements" ALTER COLUMN "show_on_boards" SET DEFAULT true;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "board_enroll_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE cascade,
	"key_hash" text NOT NULL UNIQUE,
	"created_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"used" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "board_enroll_keys_school_idx" ON "board_enroll_keys" ("school_id");
