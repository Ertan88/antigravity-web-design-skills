-- Telefon bildirimleri türe göre kanal ve simgeyle gider (uygulama kanalları açtıysa)
ALTER TABLE "push_tokens" ADD COLUMN IF NOT EXISTS "channels" boolean DEFAULT false NOT NULL;
