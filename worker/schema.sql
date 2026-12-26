CREATE TABLE IF NOT EXISTS stocks (
  symbol TEXT PRIMARY KEY,
  floor TEXT,
  price REAL,
  change_val REAL,
  change_pct REAL,
  volume INTEGER,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS scrape_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT,
  status TEXT,
  rows_count INTEGER,
  message TEXT,
  created_at TEXT
);
