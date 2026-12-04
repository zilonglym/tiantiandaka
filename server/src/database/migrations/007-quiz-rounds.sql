CREATE TABLE quiz_rounds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  child_id INTEGER NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  quiz_date TEXT NOT NULL,
  round_number INTEGER NOT NULL CHECK (round_number >= 1),
  created_at TEXT NOT NULL,
  UNIQUE (child_id, quiz_date, round_number)
);

INSERT INTO quiz_rounds (child_id, quiz_date, round_number, created_at)
SELECT child_id, quiz_date, 1, MIN(created_at)
FROM quiz_attempts
GROUP BY child_id, quiz_date;

ALTER TABLE quiz_attempts ADD COLUMN round_id INTEGER REFERENCES quiz_rounds(id);

UPDATE quiz_attempts
SET round_id = (
  SELECT quiz_rounds.id
  FROM quiz_rounds
  WHERE quiz_rounds.child_id = quiz_attempts.child_id
    AND quiz_rounds.quiz_date = quiz_attempts.quiz_date
    AND quiz_rounds.round_number = 1
);

DROP INDEX idx_quiz_attempts_question_date;
CREATE UNIQUE INDEX idx_quiz_attempts_question_round
  ON quiz_attempts(child_id, question_id, quiz_date, round_id);
