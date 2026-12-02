-- Rehberlik formlarında işletme adına imzalayan: işletme yetkilisi (contact) ya da usta öğretici (trainer)
ALTER TABLE "businesses" ADD COLUMN IF NOT EXISTS "form_signer" text DEFAULT 'contact' NOT NULL;
