CREATE TABLE task_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('school', 'family', 'english')),
  subject TEXT NOT NULL,
  title TEXT NOT NULL,
  default_stars INTEGER NOT NULL DEFAULT 0 CHECK (default_stars >= 0 AND default_stars <= 100),
  weekday_mask INTEGER NOT NULL DEFAULT 127 CHECK (weekday_mask > 0 AND weekday_mask <= 127),
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX idx_task_templates_child ON task_templates(child_id, category, sort_order);

CREATE TABLE star_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  delta INTEGER NOT NULL,
  reason TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source_id INTEGER,
  reversal_of INTEGER REFERENCES star_ledger(id) ON DELETE SET NULL,
  entry_date TEXT NOT NULL,
  client_uuid TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  UNIQUE (child_id, client_uuid)
);

CREATE INDEX idx_star_ledger_child_date ON star_ledger(child_id, entry_date);

CREATE TABLE daily_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  task_date TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('school', 'family', 'english', 'extra')),
  subject TEXT NOT NULL,
  title TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'template' CHECK (source IN ('template', 'manual')),
  client_uuid TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done')),
  planned_minutes INTEGER CHECK (planned_minutes IS NULL OR planned_minutes >= 0),
  stars INTEGER NOT NULL DEFAULT 0 CHECK (stars >= 0 AND stars <= 100),
  stars_awarded INTEGER NOT NULL DEFAULT 0,
  stars_ledger_id INTEGER REFERENCES star_ledger(id) ON DELETE SET NULL,
  started_at TEXT,
  finished_at TEXT,
  duration_seconds INTEGER CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  note TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (child_id, client_uuid)
);

CREATE INDEX idx_daily_tasks_child_date ON daily_tasks(child_id, task_date, category, sort_order);
CREATE INDEX idx_daily_tasks_updated_at ON daily_tasks(child_id, updated_at);

CREATE TABLE checkins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  daily_task_id INTEGER NOT NULL REFERENCES daily_tasks(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('check', 'uncheck')),
  stars_delta INTEGER NOT NULL DEFAULT 0,
  duration_seconds INTEGER,
  note TEXT,
  client_uuid TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  UNIQUE (child_id, client_uuid)
);

CREATE INDEX idx_checkins_child_created ON checkins(child_id, created_at);
CREATE INDEX idx_checkins_task ON checkins(daily_task_id);

CREATE TABLE attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  owner_type TEXT NOT NULL CHECK (owner_type IN ('daily_task', 'journal', 'sports_record', 'day')),
  owner_id INTEGER,
  entry_date TEXT,
  original_name TEXT NOT NULL,
  stored_name TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  client_uuid TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  UNIQUE (child_id, client_uuid)
);

CREATE INDEX idx_attachments_child_owner ON attachments(child_id, owner_type, owner_id);
CREATE INDEX idx_attachments_child_date ON attachments(child_id, entry_date);

CREATE TABLE journals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  entry_date TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  client_uuid TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (child_id, client_uuid)
);

CREATE UNIQUE INDEX idx_journals_child_date ON journals(child_id, entry_date);

CREATE TABLE sports_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  record_date TEXT NOT NULL,
  sport_type TEXT NOT NULL DEFAULT 'basketball',
  duration_seconds INTEGER NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0),
  goals INTEGER NOT NULL DEFAULT 0 CHECK (goals >= 0),
  coach_note TEXT NOT NULL DEFAULT '',
  self_note TEXT NOT NULL DEFAULT '',
  client_uuid TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (child_id, client_uuid)
);

CREATE INDEX idx_sports_records_child_date ON sports_records(child_id, record_date);

CREATE TABLE sync_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX idx_sync_log_child_created ON sync_log(child_id, created_at);
