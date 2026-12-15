ALTER TABLE "schools" ADD COLUMN IF NOT EXISTS "board_grub_hash" text;--> statement-breakpoint
ALTER TABLE "boards" ADD COLUMN IF NOT EXISTS "grub_hash" text;
