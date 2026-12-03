-- 放宽每日抽检题数上限：10 → 30。
-- SQLite 不能修改 CHECK 约束，按官方建议重建表并原样搬运数据（review_settings 没有入向外键）。

CREATE TABLE review_settings_new (
  child_id INTEGER PRIMARY KEY REFERENCES children(id) ON DELETE CASCADE,
  knowledge_intervals TEXT NOT NULL DEFAULT '1,2,4,7,15',
  wrong_question_intervals TEXT NOT NULL DEFAULT '1,2,4,7,15,30',
  daily_quiz_size INTEGER NOT NULL DEFAULT 3 CHECK (daily_quiz_size BETWEEN 1 AND 30),
  english_new_per_day INTEGER NOT NULL DEFAULT 3 CHECK (english_new_per_day BETWEEN 0 AND 20),
  english_review_per_day INTEGER NOT NULL DEFAULT 2 CHECK (english_review_per_day BETWEEN 0 AND 20),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
);

INSERT INTO review_settings_new
  (child_id, knowledge_intervals, wrong_question_intervals, daily_quiz_size,
   english_new_per_day, english_review_per_day, created_by, created_at, updated_at, version)
SELECT child_id, knowledge_intervals, wrong_question_intervals, daily_quiz_size,
       english_new_per_day, english_review_per_day, created_by, created_at, updated_at, version
FROM review_settings;

DROP TABLE review_settings;

ALTER TABLE review_settings_new RENAME TO review_settings;
