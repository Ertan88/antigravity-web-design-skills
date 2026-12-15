ALTER TABLE "schools" ADD COLUMN IF NOT EXISTS "dpa_version" integer;--> statement-breakpoint
ALTER TABLE "schools" ADD COLUMN IF NOT EXISTS "dpa_accepted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "schools" ADD COLUMN IF NOT EXISTS "dpa_accepted_by" uuid;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "schools" ADD CONSTRAINT "schools_dpa_accepted_by_users_id_fk" FOREIGN KEY ("dpa_accepted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
ALTER TABLE "signups" ADD COLUMN IF NOT EXISTS "dpa_version" integer;
