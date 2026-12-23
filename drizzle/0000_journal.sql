CREATE TABLE IF NOT EXISTS brews (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  payload TEXT,
  deleted INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0,1)),
  PRIMARY KEY (user_id,id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS brews_user_date ON brews (user_id, deleted, created_at DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS profiles (
  user_id TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
