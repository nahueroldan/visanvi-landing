-- 004_site_texts: textos del sitio editables desde /admin/textos (lista blanca en src/lib/editable-texts.ts).
-- Una fila por clave (por ejemplo `hero.title`) o por lista (`clients.items`, `faq.items`).
--   published: valor que usa el build público; NULL = el texto original de es.json.
--   draft + has_draft: cambio sin publicar. has_draft con draft NULL = "volver al original" pendiente.
--   rev: contador para detectar ediciones simultáneas de una lista (compare-and-swap).
-- "Publicar cambios" pasa draft a published en la misma sentencia que reserva el turno de publicación.
CREATE TABLE site_texts (
  key        text PRIMARY KEY CHECK (key ~ '^[a-zA-Z]+(\.[a-zA-Z0-9]+)*$' AND length(key) <= 64),
  published  jsonb,
  draft      jsonb,
  has_draft  boolean NOT NULL DEFAULT false,
  rev        integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text NOT NULL,
  CHECK (has_draft OR draft IS NULL)
);

-- Lo único que ve el build (rol de solo lectura): lo publicado.
CREATE VIEW v_public_texts AS
SELECT key, published AS value FROM site_texts WHERE published IS NOT NULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'visanvi_ro') THEN
    GRANT SELECT ON v_public_texts TO visanvi_ro;
  END IF;
END
$$;
