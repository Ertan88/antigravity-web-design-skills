-- İdarenin elle eklediği tatiller (Tatil ekle, köprü günü, tam gün): yalnızca bunlar düzenlenir ve silinir.
-- Excel'den tanınan tatiller (nöbet ve taşımalı çizelgesi) çalışma takvimi gibi salt okunurdur.
ALTER TABLE "school_holidays" ADD COLUMN IF NOT EXISTS "manual" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
-- Var olan kayıtlar: denetim kaydında elle eklendiği görülen günler (özet "2026-12-07 – 2026-12-08 · Kar tatili";
-- düzenlemede "eski günler → yeni aralık · ad")
UPDATE "school_holidays" h SET "manual" = true
WHERE EXISTS (
  SELECT 1 FROM (
    SELECT a.school_id, regexp_replace(a.summary, '^.* → ', '') AS r
    FROM "audit_logs" a
    WHERE a.entity = 'Tatil' AND a.action IN ('create', 'update') AND a.summary ~ '\d{4}-\d{2}-\d{2}'
  ) x
  WHERE x.school_id = h.school_id
    AND substring(x.r from '^(\d{4}-\d{2}-\d{2})') IS NOT NULL
    AND h.date BETWEEN substring(x.r from '^(\d{4}-\d{2}-\d{2})')::date
      AND coalesce(substring(x.r from '^\d{4}-\d{2}-\d{2} – (\d{4}-\d{2}-\d{2})'), substring(x.r from '^(\d{4}-\d{2}-\d{2})'))::date
);
