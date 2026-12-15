-- Calendar support: the confirmed visit time, the event it became, and the
-- bot's own book of visits for a deployment with no Google credentials.

ALTER TABLE requests ADD COLUMN visit_at TEXT;
ALTER TABLE requests ADD COLUMN event_id TEXT;
ALTER TABLE requests ADD COLUMN event_link TEXT;

-- One row per visit the bot itself booked. Used as the calendar when Google is
-- not configured (the demo, and any deployment without credentials), so the
-- double-booking check still has something real to check against.
CREATE TABLE IF NOT EXISTS visits (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id INTEGER,
  wa_id      TEXT,
  summary    TEXT,
  start_at   TEXT NOT NULL,
  end_at     TEXT NOT NULL,
  event_id   TEXT,
  html_link  TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_visits_start ON visits(start_at);
CREATE INDEX IF NOT EXISTS idx_visits_wa ON visits(wa_id);
