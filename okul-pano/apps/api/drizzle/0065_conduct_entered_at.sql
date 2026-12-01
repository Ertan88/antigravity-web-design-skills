ALTER TABLE "conduct_entries" ADD COLUMN IF NOT EXISTS "entered_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
UPDATE "conduct_entries" SET "entered_at" = "created_at";
