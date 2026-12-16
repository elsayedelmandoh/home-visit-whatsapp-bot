-- Core schema for the Service Provider Assistant.
-- One row per WhatsApp contact holds the conversation state, so a restart or a
-- cold start never loses where a patient was in the flow.

CREATE TABLE IF NOT EXISTS sessions (
  wa_id        TEXT PRIMARY KEY,
  state        TEXT NOT NULL DEFAULT 'idle',
  data         TEXT NOT NULL DEFAULT '{}',
  paused_until INTEGER,
  updated_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS requests (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  wa_id         TEXT NOT NULL,
  name          TEXT,
  phone         TEXT,
  area          TEXT,
  address       TEXT,
  service       TEXT,
  wanted_time   TEXT,
  notes         TEXT,
  status        TEXT NOT NULL DEFAULT 'new',
  confirmed_at  TEXT,
  reminded_24h  INTEGER NOT NULL DEFAULT 0,
  reminded_1h   INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_requests_wa ON requests(wa_id);
CREATE INDEX IF NOT EXISTS idx_requests_status ON requests(status);

-- Numbers the bot must never answer (family, friends). Matched on the last 9 digits.
CREATE TABLE IF NOT EXISTS muted_numbers (
  number     TEXT PRIMARY KEY,
  reason     TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Light audit log. Text only: no media, no attachments.
CREATE TABLE IF NOT EXISTS message_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  wa_id      TEXT,
  direction  TEXT NOT NULL,
  body       TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_log_wa ON message_log(wa_id);

-- Emergencies waiting for the provider to acknowledge them. The cron sweep
-- escalates the ones still open after three minutes.
CREATE TABLE IF NOT EXISTS emergencies (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  wa_id        TEXT NOT NULL,
  body         TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  acknowledged INTEGER NOT NULL DEFAULT 0,
  escalated_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_emergencies_open ON emergencies(acknowledged, created_at);
