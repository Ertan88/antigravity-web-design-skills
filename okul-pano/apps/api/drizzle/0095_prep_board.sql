ALTER TABLE "lesson_preps" ADD COLUMN IF NOT EXISTS "board_id" uuid REFERENCES "boards"("id") ON DELETE SET NULL;
