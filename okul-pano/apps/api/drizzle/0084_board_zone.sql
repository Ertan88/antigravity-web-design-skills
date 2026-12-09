-- Atölye ve laboratuvarın alanı (ör. "Atölye binası"): kat planında bu adla alan olur, listede bu başlık altında durur
ALTER TABLE "boards" ADD COLUMN IF NOT EXISTS "zone" text;
