-- 003_media_unique_urls: una URL de blob pertenece a una sola fila de `media`.
-- Evita que dos filas compartan un archivo (borrar o purgar una dejaría rota a la otra) y que un registro
-- repetido, o forjado, apunte a un blob ya usado.
CREATE UNIQUE INDEX media_src_uniq ON media (src);
CREATE UNIQUE INDEX media_thumb_src_uniq ON media (thumb_src) WHERE thumb_src IS NOT NULL;
CREATE UNIQUE INDEX media_poster_uniq ON media (poster) WHERE poster IS NOT NULL;
