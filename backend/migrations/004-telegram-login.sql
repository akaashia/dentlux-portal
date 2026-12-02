CREATE TABLE IF NOT EXISTS telegram_identities (
  chat_hash TEXT PRIMARY KEY,
  chat_id_enc TEXT NOT NULL,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id)
);
CREATE TABLE IF NOT EXISTS telegram_login_requests (
  id TEXT PRIMARY KEY,
  browser_hash TEXT NOT NULL UNIQUE,
  pairing_hash TEXT NOT NULL UNIQUE,
  chat_hash TEXT,
  approved_by TEXT REFERENCES users(id),
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS telegram_login_expiry ON telegram_login_requests(expires_at);
CREATE TABLE IF NOT EXISTS telegram_contact_prompts (
  chat_hash TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
