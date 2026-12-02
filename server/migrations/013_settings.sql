-- The Keeper's Desk · Setup (M1): configuration a Keeper sets from the page
-- instead of `.env`.
--
-- One row per setting the desk has changed. A key with no row falls back to
-- the environment, then to the code's own default; deleting a row is how the
-- desk puts a setting back. Keys are the environment names themselves
-- (`BURROW_HASS_URL`), so the registry in server/settings/registry.ts, the
-- environment and this table all speak one vocabulary.
--
-- Plain values are durable household configuration and go in the export
-- (`settings.json`). Secrets live in their own table, encrypted with the key
-- in `settings.key` beside the database, and never leave it: no export, no
-- audit value, no API answer ever carries one.

CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings_secrets (
  key        TEXT PRIMARY KEY,
  ciphertext TEXT NOT NULL,              -- v1.<iv>.<tag>.<data>, AES-256-GCM, the key name as AAD
  hint       TEXT NOT NULL,              -- the last four characters, or '' when the secret is short
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);
