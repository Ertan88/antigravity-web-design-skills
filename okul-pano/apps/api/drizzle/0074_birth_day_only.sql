-- KVKK (en az veri): öğrencinin doğum yılı saklanmaz; yalnızca gün ve ay (panoda doğum günü). Sabit artık yıl 2000.
UPDATE "students" SET "birth_date" = make_date(2000, extract(month from "birth_date")::int, extract(day from "birth_date")::int)
WHERE extract(year from "birth_date") <> 2000;
