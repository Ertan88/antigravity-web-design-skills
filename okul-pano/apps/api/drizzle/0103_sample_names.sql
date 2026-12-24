-- Örnek veride kullanılan iki ad değişti; daha önce açılmış okulların örnek kayıtlarında da yenilenir (KVKK).
-- Yalnızca örnek veri olarak eklenmiş kayıtlara dokunur. Eski adlar depoda yazmasın diye özetleriyle aranır.
UPDATE "duty_supervisors" d
SET "name" = CASE md5(d."name") WHEN 'e892681eb9c1af4673b56a2b0c57eedc' THEN 'Kemal Aksu' ELSE 'Derya Güler' END
FROM "schools" s
WHERE d."school_id" = s."id"
  AND md5(d."name") IN ('e892681eb9c1af4673b56a2b0c57eedc', '3ece0a3e5e0352dc0d2945df7a940dc4')
  AND (s."sample_data" -> 'dutySupervisors' @> to_jsonb(d."id"::text) OR s."slug" LIKE 'ornek-anadolu-lisesi-%');
