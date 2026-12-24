ALTER TABLE "schools" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "schools" ADD COLUMN "purge_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "schools" ADD COLUMN "purge_warned_at" timestamp with time zone;
