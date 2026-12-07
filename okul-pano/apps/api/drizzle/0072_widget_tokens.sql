-- Telefon ana ekranındaki "Okul durumu" widget'ının anahtarı (yalnızca sayı özeti; oturumla birlikte silinir)
CREATE TABLE IF NOT EXISTS "widget_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE cascade,
	"session_id" uuid NOT NULL REFERENCES "sessions"("id") ON DELETE cascade,
	"token_hash" text NOT NULL UNIQUE,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "widget_tokens_session_idx" ON "widget_tokens" ("session_id");
