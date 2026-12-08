CREATE TABLE IF NOT EXISTS "board_plan_areas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE cascade,
	"name" text NOT NULL,
	"building" text,
	"color" text DEFAULT 'indigo' NOT NULL,
	"doors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"image_url" text,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "board_plan_areas_school_idx" ON "board_plan_areas" USING btree ("school_id");--> statement-breakpoint
ALTER TABLE "boards" ADD COLUMN IF NOT EXISTS "place_name" text;--> statement-breakpoint
ALTER TABLE "boards" ADD COLUMN IF NOT EXISTS "plan" jsonb;
