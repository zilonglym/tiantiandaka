-- MVP2 补强：英语单词自动进入抽检题库

ALTER TABLE quiz_questions ADD COLUMN source TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE quiz_questions ADD COLUMN english_word_id INTEGER REFERENCES english_words(id) ON DELETE CASCADE;

-- 一个单词只生成一道题，避免重复导入时刷出多份同题。
CREATE UNIQUE INDEX idx_quiz_questions_word
  ON quiz_questions(child_id, english_word_id)
  WHERE english_word_id IS NOT NULL;
