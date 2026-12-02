CREATE TABLE IF NOT EXISTS telegram_otp (
  challenge_id TEXT PRIMARY KEY REFERENCES otp_challenges(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  locale TEXT NOT NULL CHECK (locale IN ('ru','kk')),
  chat_hash TEXT,
  opened_at TEXT
);
CREATE INDEX IF NOT EXISTS telegram_otp_chat ON telegram_otp(chat_hash,opened_at);
