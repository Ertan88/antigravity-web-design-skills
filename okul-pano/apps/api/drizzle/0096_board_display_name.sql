-- Tahta kartı: üstte sınıf ya da atölye/laboratuvar adı, altta "Tahta adı" (krokideki kod, place_name).
-- Sınıf tahtalarının görünen adı bir kez sınıfın adından yazılır (ana program öneki AMP yazılmaz; okulun ana programı
-- başkaysa tahta bir sonraki kayıtta düzelir). Atölyelerin adı atölye/laboratuvar adı olarak kalır.
UPDATE "boards" AS b
SET "name" = regexp_replace(c."name", '^AMP\s+', '', 'i')
FROM "class_groups" AS c
WHERE b."kind" = 'class' AND b."class_group_id" = c."id";
