-- ContextOS Cloud plugin artifacts v2:
-- - artifact signing metadata (ed25519 signatures) for supply-chain integrity.

alter table public.plugins
  add column if not exists artifact_signature text,
  add column if not exists artifact_signing_public_key text,
  add column if not exists artifact_signing_algorithm text;

