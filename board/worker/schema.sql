-- D1 schema for optional AI Release Kit Board & Release History

CREATE TABLE IF NOT EXISTS board_tickets (
  id TEXT PRIMARY KEY,
  number INTEGER NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  stage TEXT NOT NULL,
  whose_turn TEXT NOT NULL,
  alignment TEXT NOT NULL,
  priority TEXT NOT NULL,
  builder TEXT NOT NULL,
  labels_json TEXT NOT NULL,
  comments_json TEXT NOT NULL,
  html_url TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS board_meta (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS board_outbox (
  id TEXT PRIMARY KEY,
  ticket_number INTEGER NOT NULL,
  action TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS release_history (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  prev_main_sha TEXT,
  new_main_sha TEXT,
  summary TEXT,
  created_at INTEGER NOT NULL
);
