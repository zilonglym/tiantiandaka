-- MVP2：复习闭环（知识点 / 错题 / 艾宾浩斯排程 / 每日抽检 / 英语单词与周模板 / 语文培训打卡 / 预习计划）

-- 预习与周模板生成的每日任务需要区分来源，便于统计与删除策略。
ALTER TABLE daily_tasks ADD COLUMN origin TEXT NOT NULL DEFAULT 'self';

CREATE TABLE review_settings (
  child_id INTEGER PRIMARY KEY REFERENCES children(id) ON DELETE CASCADE,
  knowledge_intervals TEXT NOT NULL DEFAULT '1,2,4,7,15',
  wrong_question_intervals TEXT NOT NULL DEFAULT '1,2,4,7,15,30',
  daily_quiz_size INTEGER NOT NULL DEFAULT 3 CHECK (daily_quiz_size BETWEEN 1 AND 10),
  english_new_per_day INTEGER NOT NULL DEFAULT 3 CHECK (english_new_per_day BETWEEN 0 AND 20),
  english_review_per_day INTEGER NOT NULL DEFAULT 2 CHECK (english_review_per_day BETWEEN 0 AND 20),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE knowledge_points (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  mastery INTEGER NOT NULL DEFAULT 3 CHECK (mastery BETWEEN 0 AND 5),
  status TEXT NOT NULL DEFAULT 'learning' CHECK (status IN ('learning', 'mastered', 'archived')),
  first_learned_on TEXT NOT NULL,
  last_reviewed_on TEXT,
  client_uuid TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (child_id, client_uuid)
);

CREATE INDEX idx_knowledge_points_child ON knowledge_points(child_id, subject, status);

CREATE TABLE wrong_questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  knowledge_point_id INTEGER REFERENCES knowledge_points(id) ON DELETE SET NULL,
  subject TEXT NOT NULL,
  question TEXT NOT NULL,
  answer TEXT NOT NULL DEFAULT '',
  analysis TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'redoing', 'mastered')),
  mastery INTEGER NOT NULL DEFAULT 2 CHECK (mastery BETWEEN 0 AND 5),
  wrong_count INTEGER NOT NULL DEFAULT 1 CHECK (wrong_count >= 0),
  last_wrong_on TEXT,
  client_uuid TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (child_id, client_uuid)
);

CREATE INDEX idx_wrong_questions_child ON wrong_questions(child_id, status, subject);

CREATE TABLE review_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('knowledge_point', 'wrong_question')),
  target_id INTEGER NOT NULL,
  stage_index INTEGER NOT NULL DEFAULT 0 CHECK (stage_index >= 0),
  interval_days INTEGER NOT NULL DEFAULT 1 CHECK (interval_days >= 1),
  due_on TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'skipped')),
  result TEXT CHECK (result IS NULL OR result IN ('recalled', 'partial', 'forgot')),
  reviewed_at TEXT,
  client_uuid TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (child_id, target_type, target_id, due_on)
);

CREATE INDEX idx_review_plans_due ON review_plans(child_id, due_on, status);
CREATE INDEX idx_review_plans_target ON review_plans(child_id, target_type, target_id);

CREATE TABLE quiz_questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  knowledge_point_id INTEGER REFERENCES knowledge_points(id) ON DELETE SET NULL,
  subject TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('choice', 'fill')),
  stem TEXT NOT NULL,
  options_json TEXT NOT NULL DEFAULT '[]',
  answer TEXT NOT NULL,
  explanation TEXT NOT NULL DEFAULT '',
  answered_count INTEGER NOT NULL DEFAULT 0 CHECK (answered_count >= 0),
  wrong_count INTEGER NOT NULL DEFAULT 0 CHECK (wrong_count >= 0),
  last_wrong_on TEXT,
  last_answered_on TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  client_uuid TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (child_id, client_uuid)
);

CREATE INDEX idx_quiz_questions_child ON quiz_questions(child_id, active, subject);

CREATE TABLE quiz_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES quiz_questions(id) ON DELETE CASCADE,
  quiz_date TEXT NOT NULL,
  answer TEXT NOT NULL DEFAULT '',
  is_correct INTEGER NOT NULL CHECK (is_correct IN (0, 1)),
  client_uuid TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  UNIQUE (child_id, client_uuid)
);

CREATE INDEX idx_quiz_attempts_date ON quiz_attempts(child_id, quiz_date);
CREATE UNIQUE INDEX idx_quiz_attempts_question_date ON quiz_attempts(child_id, question_id, quiz_date);

CREATE TABLE english_words (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  word TEXT NOT NULL,
  meaning TEXT NOT NULL DEFAULT '',
  example TEXT NOT NULL DEFAULT '',
  example_translation TEXT NOT NULL DEFAULT '',
  scope TEXT NOT NULL DEFAULT 'extra' CHECK (scope IN ('school', 'extra')),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'learning', 'mastered')),
  wrong_count INTEGER NOT NULL DEFAULT 0 CHECK (wrong_count >= 0),
  learned_on TEXT,
  client_uuid TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (child_id, client_uuid)
);

CREATE INDEX idx_english_words_child ON english_words(child_id, status, scope);

CREATE TABLE english_week_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('study', 'morning')),
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  title TEXT NOT NULL,
  main_task TEXT NOT NULL DEFAULT '',
  method TEXT NOT NULL DEFAULT '',
  minutes INTEGER NOT NULL DEFAULT 0 CHECK (minutes >= 0),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (child_id, kind, weekday)
);

CREATE TABLE training_checkins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  checkin_date TEXT NOT NULL,
  teacher_content TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  client_uuid TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (child_id, checkin_date)
);

CREATE INDEX idx_training_checkins_child_date ON training_checkins(child_id, checkin_date);

CREATE TABLE preview_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  grade TEXT NOT NULL DEFAULT '',
  textbook TEXT NOT NULL DEFAULT '',
  unit TEXT NOT NULL DEFAULT '',
  lesson TEXT NOT NULL,
  objectives TEXT NOT NULL DEFAULT '',
  tasks_json TEXT NOT NULL DEFAULT '[]',
  plan_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'applied')),
  client_uuid TEXT NOT NULL,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (child_id, client_uuid)
);

CREATE INDEX idx_preview_plans_child_date ON preview_plans(child_id, plan_date);

-- 附件需要挂到错题与语文培训打卡上；SQLite 无法修改 CHECK，按官方建议重建表。
CREATE TABLE attachments_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  owner_type TEXT NOT NULL CHECK (owner_type IN ('daily_task', 'journal', 'sports_record', 'day', 'wrong_question', 'training_checkin')),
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

INSERT INTO attachments_new
  (id, child_id, owner_type, owner_id, entry_date, original_name, stored_name, mime_type,
   size_bytes, sha256, client_uuid, created_by, created_at)
SELECT id, child_id, owner_type, owner_id, entry_date, original_name, stored_name, mime_type,
       size_bytes, sha256, client_uuid, created_by, created_at
FROM attachments;

DROP TABLE attachments;

ALTER TABLE attachments_new RENAME TO attachments;

CREATE INDEX idx_attachments_child_owner ON attachments(child_id, owner_type, owner_id);
CREATE INDEX idx_attachments_child_date ON attachments(child_id, entry_date);
