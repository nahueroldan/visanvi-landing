-- 002_form_tokens: tokens de un solo uso de los formularios de alta (idempotencia ante doble clic).
-- Solo se guarda el SHA-256 del token; el cron borra los de más de 7 días.
CREATE TABLE form_tokens (
  token_hash text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);
