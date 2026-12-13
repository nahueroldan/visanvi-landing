-- 001_init: base del panel admin (etapa 2). Ver docs/admin-design.md.
-- Fechas en hora local de Argentina (sin zona): `date` y `time`.

CREATE TABLE events (
  id               text PRIMARY KEY CHECK (id ~ '^[a-z0-9-]+$'),
  type             text NOT NULL CHECK (type IN ('taller', 'feria')),
  title            text NOT NULL CHECK (length(title) > 0),
  subtitle         text,
  date             date NOT NULL,
  start_time       time NOT NULL,
  end_time         time,
  place            text NOT NULL CHECK (length(place) > 0),
  description      text,
  cta              text,
  whatsapp_message text,
  reserve_url      text CHECK (reserve_url IS NULL OR reserve_url ~ '^https://'),
  status           text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'deleted')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  deleted_at       timestamptz
);
CREATE INDEX events_status_date_idx ON events (status, date);

CREATE TABLE media (
  id          text PRIMARY KEY CHECK (id ~ '^[a-z0-9-]+$'),
  type        text NOT NULL CHECK (type IN ('image', 'video')),
  category    text NOT NULL CHECK (category IN ('taller', 'macetas', 'kokedamas', 'ferias')),
  src         text NOT NULL CHECK (src ~ '^https://'),
  thumb_src   text CHECK (thumb_src IS NULL OR thumb_src ~ '^https://'),
  poster      text CHECK (poster IS NULL OR poster ~ '^https://'),
  alt_es      text NOT NULL CHECK (char_length(btrim(alt_es)) BETWEEN 5 AND 200),
  caption     text,
  sort_order  integer NOT NULL DEFAULT 0,
  width       integer CHECK (width IS NULL OR width > 0),
  height      integer CHECK (height IS NULL OR height > 0),
  status      text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'deleted')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  deleted_at  timestamptz,
  CHECK (type <> 'video' OR poster IS NOT NULL)
);
CREATE INDEX media_status_order_idx ON media (status, sort_order, id);

-- Solo se guarda el SHA-256 del token de sesión.
CREATE TABLE sessions (
  token_hash          text PRIMARY KEY,
  email               text NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  last_seen_at        timestamptz NOT NULL DEFAULT now(),
  expires_at          timestamptz NOT NULL,
  absolute_expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_email_idx ON sessions (email);

CREATE TABLE rate_limits (
  key          text NOT NULL,
  window_start timestamptz NOT NULL,
  count        integer NOT NULL DEFAULT 1,
  PRIMARY KEY (key, window_start)
);

-- Una sola fila: si hay cambios guardados sin publicar y cuándo se publicó por última vez.
CREATE TABLE site_state (
  id              integer PRIMARY KEY CHECK (id = 1),
  dirty           boolean NOT NULL DEFAULT false,
  last_change_at  timestamptz,
  last_publish_at timestamptz
);
INSERT INTO site_state (id) VALUES (1);

CREATE TABLE audit_log (
  id         bigserial PRIMARY KEY,
  at         timestamptz NOT NULL DEFAULT now(),
  actor      text NOT NULL,
  action     text NOT NULL,
  entity     text NOT NULL,
  entity_id  text,
  detail     jsonb
);
CREATE INDEX audit_log_at_idx ON audit_log (at DESC);

-- Vistas públicas: solo lo publicado, con la forma que consume el loader del build.
-- Las vistas corren con los permisos de su dueño: el rol de solo lectura (DATABASE_URL_RO)
-- solo necesita SELECT sobre ellas, no sobre las tablas.
CREATE VIEW v_public_events AS
SELECT id, type, title, subtitle,
       to_char(date, 'YYYY-MM-DD') AS date,
       to_char(start_time, 'HH24:MI') AS start_time,
       to_char(end_time, 'HH24:MI') AS end_time,
       place, description, cta, whatsapp_message, reserve_url
FROM events
WHERE status = 'published';

CREATE VIEW v_public_media AS
SELECT id, type, category, src, thumb_src, poster, alt_es, caption, sort_order, width, height
FROM media
WHERE status = 'published';

-- Si existe el rol de solo lectura (se crea a mano en Neon), solo ve las vistas.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'visanvi_ro') THEN
    GRANT SELECT ON v_public_events, v_public_media TO visanvi_ro;
  END IF;
END
$$;
