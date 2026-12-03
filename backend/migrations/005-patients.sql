CREATE TABLE IF NOT EXISTS patient_profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  email_enc TEXT, birth_enc TEXT, locale TEXT CHECK(locale IN ('ru','kk'))
);
CREATE TABLE IF NOT EXISTS booking_requests (
  id TEXT PRIMARY KEY, booking_id TEXT NOT NULL REFERENCES bookings(id),
  kind TEXT NOT NULL CHECK(kind IN ('move','cancel')),
  requested_date TEXT, requested_time TEXT, expected_version TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
  created_at TEXT NOT NULL, decided_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_request ON booking_requests(booking_id) WHERE status='pending';
CREATE INDEX IF NOT EXISTS visit_requests ON booking_requests(booking_id,created_at);
CREATE INDEX IF NOT EXISTS patient_visits ON bookings(patient_id,date,time);
CREATE TABLE IF NOT EXISTS telegram_dialogs (
  chat_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token TEXT NOT NULL, state TEXT NOT NULL, expires_at TEXT NOT NULL
);
