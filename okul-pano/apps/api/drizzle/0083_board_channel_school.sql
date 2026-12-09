-- Güncelleme kanalı okulun ayarı olur: deneme kanalında tahtası olan okul "deneme" seçili başlar, bütün tahtaları izler
UPDATE "schools" SET "settings" = jsonb_set(coalesce("settings", '{}'::jsonb), '{boardChannel}', '"beta"')
WHERE "id" IN (SELECT DISTINCT "school_id" FROM "boards" WHERE "channel" = 'beta');
--> statement-breakpoint
UPDATE "boards" SET "channel" = 'beta' WHERE "school_id" IN (SELECT "id" FROM "schools" WHERE "settings"->>'boardChannel' = 'beta');
