import { AppError } from '../errors.js';
import { diffDays } from '../lib/date.js';
import {
  parseClientUuid,
  parseDate,
  parseInteger,
  parseRequiredText,
  parseText
} from '../lib/validation.js';
import { writeAudit } from './audit-service.js';
import { createWrongQuestion } from './knowledge-service.js';
import {
  MAX_MASTERY,
  computeForgettingRisk,
  getReviewSettings
} from './review-service.js';

const QUESTION_TYPES = new Set(['choice', 'fill']);
const MAX_OPTIONS = 6;

/**
 * Convert a quiz_questions row into the API representation.
 * @param {object} row Raw database row.
 * @returns {object} Question in camelCase with parsed options.
 */
export function toQuizQuestionJson(row) {
  let options = [];
  try {
    const parsed = JSON.parse(row.options_json ?? '[]');
    options = Array.isArray(parsed) ? parsed : [];
  } catch {
    options = [];
  }
  return {
    id: row.id,
    knowledgePointId: row.knowledge_point_id,
    englishWordId: row.english_word_id ?? null,
    source: row.source ?? 'manual',
    subject: row.subject,
    type: row.type,
    stem: row.stem,
    options,
    answer: row.answer,
    explanation: row.explanation,
    answeredCount: row.answered_count,
    wrongCount: row.wrong_count,
    lastWrongOn: row.last_wrong_on,
    active: Boolean(row.active),
    clientUuid: row.client_uuid,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version
  };
}

function parseQuestionType(value) {
  if (typeof value !== 'string' || !QUESTION_TYPES.has(value)) {
    throw new AppError(400, '题型须为 choice 或 fill', 'INVALID_QUESTION_TYPE');
  }
  return value;
}

function parseOptions(value, type) {
  if (type === 'fill') {
    return [];
  }
  if (!Array.isArray(value) || value.length < 2 || value.length > MAX_OPTIONS) {
    throw new AppError(400, `选择题需要 2-${MAX_OPTIONS} 个选项`, 'INVALID_QUESTION_OPTIONS');
  }
  const options = value.map((option, index) => {
    const text = parseText(option, { field: `选项 ${index + 1}`, maxLength: 200 });
    if (!text) {
      throw new AppError(400, `选项 ${index + 1} 不能为空`, 'INVALID_QUESTION_OPTIONS');
    }
    return text;
  });
  return options;
}

function normalizeAnswer(value) {
  return String(value ?? '').trim().toLowerCase().replace(/\s+/g, '');
}

function normalizeMissingLetters(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map((part) => Array.from(part).slice(1).join(''))
    .join('');
}

/**
 * List the question bank for a child.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, subject?: string, activeOnly?: boolean}} options Filter scope.
 * @returns {object[]} Questions ordered by recency.
 */
export function listQuizQuestions(database, { childId, subject, activeOnly = true }) {
  syncWordQuizQuestions(database, { childId });
  let sql = 'SELECT * FROM quiz_questions WHERE child_id = ?';
  const params = [childId];
  if (activeOnly) {
    sql += ' AND active = 1';
  }
  if (subject) {
    sql += ' AND subject = ?';
    params.push(subject);
  }
  sql += ' ORDER BY updated_at DESC LIMIT 300';
  return database.prepare(sql).all(...params).map(toQuizQuestionJson);
}

/**
 * Create a question in the抽检题库.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {object} payload Create payload.
 * @returns {object} Created question.
 */
export function createQuizQuestion(database, {
  childId,
  subject,
  knowledgePointId = null,
  type,
  stem,
  options,
  answer,
  explanation,
  clientUuid,
  userId = null
}) {
  const cleanSubject = parseRequiredText(subject, { field: '学科', maxLength: 24 });
  const cleanType = parseQuestionType(type);
  const cleanStem = parseRequiredText(stem, { field: '题干', maxLength: 2000 });
  const cleanOptions = parseOptions(options, cleanType);
  const cleanAnswer = parseRequiredText(answer, { field: '答案', maxLength: 200 });
  const cleanExplanation = parseText(explanation, { field: '解析', maxLength: 2000 });
  const key = parseClientUuid(clientUuid);

  const duplicate = database.prepare(
    'SELECT * FROM quiz_questions WHERE child_id = ? AND client_uuid = ?'
  ).get(childId, key);
  if (duplicate) {
    return { question: toQuizQuestionJson(duplicate), duplicate: true };
  }

  let linkedKnowledgePoint = null;
  if (knowledgePointId !== null && knowledgePointId !== undefined && knowledgePointId !== '') {
    const id = parseInteger(knowledgePointId, { field: '知识点 ID', min: 1 });
    const found = database.prepare('SELECT id FROM knowledge_points WHERE id = ? AND child_id = ?')
      .get(id, childId);
    if (!found) {
      throw new AppError(404, '关联的知识点不存在', 'KNOWLEDGE_POINT_NOT_FOUND');
    }
    linkedKnowledgePoint = id;
  }

  const now = new Date().toISOString();
  const result = database.prepare(`
    INSERT INTO quiz_questions
      (child_id, knowledge_point_id, subject, type, stem, options_json, answer, explanation,
       client_uuid, created_by, created_at, updated_at, version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `).run(
    childId,
    linkedKnowledgePoint,
    cleanSubject,
    cleanType,
    cleanStem,
    JSON.stringify(cleanOptions),
    cleanAnswer,
    cleanExplanation,
    key,
    userId,
    now,
    now
  );

  writeAudit(database, {
    childId,
    userId,
    action: 'quiz_question.created',
    entityType: 'quiz_question',
    entityId: Number(result.lastInsertRowid),
    detail: { subject: cleanSubject, type: cleanType }
  });

  return {
    question: toQuizQuestionJson(
      database.prepare('SELECT * FROM quiz_questions WHERE id = ?').get(Number(result.lastInsertRowid))
    ),
    duplicate: false
  };
}

/**
 * Update or archive a question.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, questionId: number, patch: object, userId?: number|null}} options Update payload.
 * @returns {object} Updated question.
 */
export function updateQuizQuestion(database, { childId, questionId, patch, userId = null }) {
  const existing = database.prepare(
    'SELECT * FROM quiz_questions WHERE id = ? AND child_id = ?'
  ).get(questionId, childId);
  if (!existing) {
    throw new AppError(404, '题目不存在', 'QUIZ_QUESTION_NOT_FOUND');
  }
  const type = patch?.type === undefined ? existing.type : parseQuestionType(patch.type);
  const stem = patch?.stem === undefined
    ? existing.stem
    : parseRequiredText(patch.stem, { field: '题干', maxLength: 2000 });
  const options = patch?.options === undefined
    ? JSON.parse(existing.options_json ?? '[]')
    : parseOptions(patch.options, type);
  const answer = patch?.answer === undefined
    ? existing.answer
    : parseRequiredText(patch.answer, { field: '答案', maxLength: 200 });
  const explanation = patch?.explanation === undefined
    ? existing.explanation
    : parseText(patch.explanation, { field: '解析', maxLength: 2000 });
  const active = patch?.active === undefined ? existing.active : (patch.active ? 1 : 0);

  const now = new Date().toISOString();
  database.prepare(`
    UPDATE quiz_questions
    SET type = ?, stem = ?, options_json = ?, answer = ?, explanation = ?, active = ?,
        updated_at = ?, version = version + 1
    WHERE id = ? AND child_id = ?
  `).run(type, stem, JSON.stringify(options), answer, explanation, active, now, questionId, childId);

  writeAudit(database, {
    childId,
    userId,
    action: 'quiz_question.updated',
    entityType: 'quiz_question',
    entityId: questionId,
    detail: { active }
  });

  return toQuizQuestionJson(database.prepare('SELECT * FROM quiz_questions WHERE id = ?').get(questionId));
}

/**
 * Risk score used to pick the questions most likely to be forgotten today.
 * @param {object} row Raw quiz_questions row joined with knowledge point mastery.
 * @param {string} date Target date.
 * @returns {number} Risk score, higher means more urgent.
 */
function questionRisk(row, date) {
  const daysSinceAnswered = row.last_answered_on ? Math.max(0, diffDays(row.last_answered_on, date)) : 30;
  const mastery = row.kp_mastery ?? 3;
  return computeForgettingRisk({
    wrongCount: row.wrong_count,
    mastery,
    daysSinceReview: daysSinceAnswered
  }) + (row.due_reviews ?? 0) * 2;
}

/**
 * Strip the answer before sending a question to the client.
 * @param {object} row Raw quiz_questions row.
 * @returns {object} Question without answer or explanation.
 */
function toPublicQuestionJson(row) {
  const { answer: _answer, explanation: _explanation, ...rest } = toQuizQuestionJson(row);
  return rest;
}

/**
 * Pick today's quiz: answered questions plus the riskiest unanswered ones.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, date: string, userId?: number|null}} options Query scope.
 * @returns {{date: string, questions: object[], answered: object[], summary: object}} Daily quiz payload.
 */
export function getDailyQuiz(database, { childId, date, userId = null }) {
  syncWordQuizQuestions(database, { childId, userId });
  const settings = getReviewSettings(database, { childId, userId });
  let round = database.prepare(`
    SELECT * FROM quiz_rounds
    WHERE child_id = ? AND quiz_date = ?
    ORDER BY round_number DESC
    LIMIT 1
  `).get(childId, date);
  if (!round) {
    const now = new Date().toISOString();
    const result = database.prepare(`
      INSERT INTO quiz_rounds (child_id, quiz_date, round_number, created_at)
      VALUES (?, ?, 1, ?)
    `).run(childId, date, now);
    round = database.prepare('SELECT * FROM quiz_rounds WHERE id = ?')
      .get(Number(result.lastInsertRowid));
  }

  // `a.answer` 是孩子写的答案，`q.answer` 是标准答案：必须分别起别名，否则同名列会被覆盖。
  const attempts = database.prepare(`
    SELECT a.id, a.question_id, a.quiz_date, a.round_id, a.answer AS given_answer, a.is_correct, a.created_at,
           q.subject, q.type, q.stem, q.options_json, q.answer AS correct_answer, q.explanation
    FROM quiz_attempts a
    JOIN quiz_questions q ON q.id = a.question_id AND q.child_id = a.child_id
    WHERE a.child_id = ? AND a.quiz_date = ?
    ORDER BY a.id
  `).all(childId, date);
  const roundAttempts = attempts.filter((attempt) => attempt.round_id === round.id);

  const answered = attempts.map((row) => ({
    attemptId: row.id,
    questionId: row.question_id,
    roundId: row.round_id,
    subject: row.subject,
    type: row.type,
    stem: row.stem,
    options: JSON.parse(row.options_json ?? '[]'),
    answer: row.given_answer,
    correctAnswer: row.correct_answer,
    isCorrect: Boolean(row.is_correct),
    explanation: row.explanation,
    createdAt: row.created_at
  }));

  const answeredIds = new Set(roundAttempts.map((row) => row.question_id));
  const remaining = Math.max(0, settings.dailyQuizSize - roundAttempts.length);
  const candidates = database.prepare(`
    SELECT q.*, kp.mastery AS kp_mastery,
           (SELECT COUNT(*) FROM review_plans rp
             WHERE rp.child_id = q.child_id AND rp.status = 'pending' AND rp.due_on <= ?
               AND ((rp.target_type = 'knowledge_point' AND rp.target_id = q.knowledge_point_id))) AS due_reviews
    FROM quiz_questions q
    LEFT JOIN knowledge_points kp ON kp.id = q.knowledge_point_id AND kp.child_id = q.child_id
    WHERE q.child_id = ? AND q.active = 1
  `).all(date, childId);

  const questions = candidates
    .filter((row) => !answeredIds.has(row.id))
    .map((row) => ({ row, risk: questionRisk(row, date) }))
    .sort((left, right) => right.risk - left.risk || left.row.id - right.row.id)
    .slice(0, remaining)
    .map(({ row }) => toPublicQuestionJson(row));

  return {
    date,
    round: { id: round.id, number: round.round_number },
    questions,
    answered,
    summary: {
      target: settings.dailyQuizSize,
      answered: roundAttempts.length,
      correct: roundAttempts.filter((row) => row.is_correct === 1).length,
      remaining: Math.max(0, settings.dailyQuizSize - roundAttempts.length)
    }
  };
}

/**
 * Start another quiz round after the current round has no unanswered questions.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, date: string, userId?: number|null}} options Round scope.
 * @returns {{id: number, number: number}} New round.
 */
export function startDailyQuizRound(database, { childId, date, userId = null }) {
  const current = getDailyQuiz(database, { childId, date, userId });
  if (current.questions.length > 0) {
    throw new AppError(400, '请先完成本轮抽检', 'QUIZ_ROUND_INCOMPLETE');
  }
  if (current.answered.length === 0) {
    throw new AppError(400, '题库没有可用题目，暂时无法重新抽检', 'QUIZ_EMPTY');
  }

  const now = new Date().toISOString();
  return database.transaction(() => {
    const latest = database.prepare(`
      SELECT * FROM quiz_rounds
      WHERE child_id = ? AND quiz_date = ?
      ORDER BY round_number DESC
      LIMIT 1
    `).get(childId, date);
    if (latest.id !== current.round.id) {
      throw new AppError(409, '新一轮抽检已开始，请刷新页面', 'QUIZ_ROUND_CHANGED');
    }
    const number = latest.round_number + 1;
    const result = database.prepare(`
      INSERT INTO quiz_rounds (child_id, quiz_date, round_number, created_at)
      VALUES (?, ?, ?, ?)
    `).run(childId, date, number, now);
    return { id: Number(result.lastInsertRowid), number };
  })();
}

/**
 * Grade one answer, record it and push wrong answers back into the wrong-question loop.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, questionId: number, roundId?: number, date: string, answer: string, clientUuid: string, userId?: number|null}} options Attempt payload.
 * @returns {object} Grading result.
 */
export function submitQuizAnswer(database, {
  childId,
  questionId,
  roundId,
  date,
  answer,
  clientUuid,
  userId = null
}) {
  const cleanDate = parseDate(date, '抽检日期');
  const key = parseClientUuid(clientUuid);
  const cleanAnswer = parseText(answer, { field: '作答内容', maxLength: 500 });
  let round = roundId
    ? database.prepare('SELECT * FROM quiz_rounds WHERE id = ? AND child_id = ? AND quiz_date = ?')
      .get(roundId, childId, cleanDate)
    : database.prepare(`
      SELECT * FROM quiz_rounds
      WHERE child_id = ? AND quiz_date = ?
      ORDER BY round_number DESC
      LIMIT 1
    `).get(childId, cleanDate);
  if (!round) {
    getDailyQuiz(database, { childId, date: cleanDate, userId });
    round = database.prepare(`
      SELECT * FROM quiz_rounds
      WHERE child_id = ? AND quiz_date = ?
      ORDER BY round_number DESC
      LIMIT 1
    `).get(childId, cleanDate);
  }
  if (!round) {
    throw new AppError(400, '抽检轮次不存在，请刷新后重试', 'QUIZ_ROUND_NOT_FOUND');
  }

  const existingAttempt = database.prepare(
    'SELECT * FROM quiz_attempts WHERE child_id = ? AND client_uuid = ?'
  ).get(childId, key);
  if (existingAttempt) {
    return buildAttemptResult(database, { childId, attempt: existingAttempt, duplicate: true });
  }

  const latestRound = database.prepare(`
    SELECT id FROM quiz_rounds
    WHERE child_id = ? AND quiz_date = ?
    ORDER BY round_number DESC
    LIMIT 1
  `).get(childId, cleanDate);
  if (latestRound?.id !== round.id) {
    throw new AppError(409, '抽检轮次已结束，请刷新页面', 'QUIZ_ROUND_CHANGED');
  }

  const question = database.prepare(
    'SELECT * FROM quiz_questions WHERE id = ? AND child_id = ? AND active = 1'
  ).get(questionId, childId);
  if (!question) {
    throw new AppError(404, '题目不存在或已停用', 'QUIZ_QUESTION_NOT_FOUND');
  }

  const alreadyAnswered = database.prepare(
    'SELECT 1 AS found FROM quiz_attempts WHERE child_id = ? AND question_id = ? AND quiz_date = ? AND round_id = ?'
  ).get(childId, questionId, cleanDate, round.id);
  if (alreadyAnswered) {
    throw new AppError(400, '这道题本轮已经作答过了', 'QUIZ_ALREADY_ANSWERED');
  }

  const normalizedAnswer = normalizeAnswer(cleanAnswer);
  const normalizedCorrectAnswer = normalizeAnswer(question.answer);
  const isWordFill = question.source === WORD_QUESTION_SOURCE && question.type === 'fill';
  const isCorrect = normalizedAnswer === normalizedCorrectAnswer
    || (isWordFill && normalizedAnswer === normalizeMissingLetters(question.answer))
    ? 1
    : 0;
  const now = new Date().toISOString();

  const attemptId = database.transaction(() => {
    const inserted = database.prepare(`
      INSERT INTO quiz_attempts (child_id, question_id, quiz_date, round_id, answer, is_correct, client_uuid, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(childId, questionId, cleanDate, round.id, cleanAnswer, isCorrect, key, userId, now);

    database.prepare(`
      UPDATE quiz_questions
      SET answered_count = answered_count + 1,
          wrong_count = wrong_count + ?,
          last_wrong_on = CASE WHEN ? = 0 THEN ? ELSE last_wrong_on END,
          last_answered_on = ?,
          updated_at = ?,
          version = version + 1
      WHERE id = ? AND child_id = ?
    `).run(isCorrect ? 0 : 1, isCorrect, cleanDate, cleanDate, now, questionId, childId);

    return Number(inserted.lastInsertRowid);
  })();

  let wrongQuestionId = null;
  if (!isCorrect) {
    wrongQuestionId = pushWrongQuestion(database, { childId, question, cleanDate, userId, key });
  }

  writeAudit(database, {
    childId,
    userId,
    action: 'quiz.answered',
    entityType: 'quiz_question',
    entityId: questionId,
    detail: { isCorrect: Boolean(isCorrect), date: cleanDate, wrongQuestionId }
  });

  return buildAttemptResult(database, {
    childId,
    attempt: database.prepare('SELECT * FROM quiz_attempts WHERE id = ?').get(attemptId),
    duplicate: false,
    wrongQuestionId
  });
}

function buildAttemptResult(database, { childId, attempt, duplicate, wrongQuestionId = null }) {
  const question = database.prepare('SELECT * FROM quiz_questions WHERE id = ? AND child_id = ?')
    .get(attempt.question_id, childId);
  return {
    attemptId: attempt.id,
    questionId: attempt.question_id,
    quizDate: attempt.quiz_date,
    answer: attempt.answer,
    correctAnswer: question?.answer ?? '',
    explanation: question?.explanation ?? '',
    isCorrect: attempt.is_correct === 1,
    wrongQuestionId,
    duplicate
  };
}

function pushWrongQuestion(database, { childId, question, cleanDate, userId, key }) {
  const duplicate = database.prepare(`
    SELECT * FROM wrong_questions
    WHERE child_id = ? AND question = ? AND status != 'mastered'
    ORDER BY id DESC LIMIT 1
  `).get(childId, question.stem);

  if (duplicate) {
    database.prepare(`
      UPDATE wrong_questions
      SET wrong_count = wrong_count + 1, mastery = MAX(0, mastery - 1),
          last_wrong_on = ?, updated_at = ?, version = version + 1
      WHERE id = ? AND child_id = ?
    `).run(cleanDate, new Date().toISOString(), duplicate.id, childId);
    return duplicate.id;
  }

  const created = createWrongQuestion(database, {
    childId,
    subject: question.subject,
    knowledgePointId: question.knowledge_point_id,
    question: question.stem,
    answer: question.answer,
    analysis: question.explanation,
    reason: '抽检答错',
    status: 'open',
    mastery: Math.max(0, MAX_MASTERY - 3),
    wrongOn: cleanDate,
    clientUuid: `${key}-wq`.slice(0, 64),
    userId
  });
  return created.wrongQuestion.id;
}

const WORD_QUESTION_SOURCE = 'word';
const MAX_OPTIONS_PER_WORD_QUESTION = 4;

function hashSeed(text) {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function shuffledOptions(options, seedText) {
  const result = [...options];
  let seed = hashSeed(seedText);
  for (let index = result.length - 1; index > 0; index -= 1) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const randomIndex = (seed >>> 0) % (index + 1);
    [result[index], result[randomIndex]] = [result[randomIndex], result[index]];
  }
  return result;
}

function firstLetterHint(word) {
  return word
    .trim()
    .split(/\s+/)
    .map((part) => {
      let revealed = false;
      return Array.from(part).map((character) => {
        if (!/[a-z]/i.test(character)) {
          return character;
        }
        if (!revealed) {
          revealed = true;
          return character;
        }
        return '_';
      }).join(' ');
    })
    .join(' / ');
}

/**
 * Build the question content for one English word.
 *
 * 选择题和填空题稳定交替；填空仅显示各词首字母，答案允许填写剩余字母；
 * 没有可用干扰项时仍退化为填空题，保证词库再小也能抽检。
 * @param {{word: object, siblings: object[]}} options Word and its sibling words.
 * @returns {{type: 'choice'|'fill', stem: string, options: string[], answer: string}} Question draft.
 */
function buildWordQuestion({ word, siblings }) {
  const meaning = (word.meaning || '').trim();
  if (!meaning) {
    return {
      type: 'fill',
      stem: `请写出下面单词的中文意思：${word.word}`,
      options: [],
      answer: ''
    };
  }

  const candidates = siblings
    .filter((row) => row.id !== word.id && row.meaning?.trim() && row.meaning.trim() !== meaning)
    .reduce((unique, row) => (
      unique.some((candidate) => candidate.meaning.trim() === row.meaning.trim())
        ? unique
        : [...unique, row]
    ), []);
  const shuffledCandidates = shuffledOptions(
    candidates,
    `distractors:${word.id}:${word.word}:${word.meaning}:${word.category_code ?? ''}`
  );
  const categoryParent = word.category_parent_code ?? null;
  const selected = [];
  const addCandidate = (candidate) => {
    if (candidate && selected.length < MAX_OPTIONS_PER_WORD_QUESTION - 1) {
      selected.push(candidate);
    }
  };
  if (categoryParent) {
    addCandidate(shuffledCandidates.find((row) => row.category_parent_code === categoryParent));
  }

  const groupedCandidates = new Map();
  for (const candidate of shuffledCandidates) {
    const group = candidate.category_parent_code ?? candidate.category_code ?? null;
    if (!group || group === categoryParent || selected.includes(candidate)) {
      continue;
    }
    if (!groupedCandidates.has(group)) {
      groupedCandidates.set(group, candidate);
    }
  }
  for (const candidate of groupedCandidates.values()) {
    addCandidate(candidate);
  }
  for (const candidate of shuffledCandidates) {
    addCandidate(candidate);
  }
  const distractors = selected.map((row) => row.meaning.trim());

  if (distractors.length >= 1 && word.id % 2 === 0) {
    return {
      type: 'fill',
      stem: `“${meaning}” 用英语怎么说？首字母提示：${firstLetterHint(word.word)}`,
      options: [],
      answer: word.word
    };
  }

  if (distractors.length >= 1) {
    const options = shuffledOptions(
      [meaning, ...distractors],
      `word:${word.id}:${word.word}:${word.meaning}`
    );
    return {
      type: 'choice',
      stem: `${word.word} 的中文意思是？`,
      options,
      answer: meaning
    };
  }
  return {
    type: 'fill',
    stem: meaning
      ? `“${meaning}” 用英语怎么说？首字母提示：${firstLetterHint(word.word)}`
      : `请写出下面单词的中文意思：${word.word}`,
    options: [],
    answer: meaning ? word.word : word.meaning
  };
}

/**
 * Create or refresh the quiz question generated from one English word.
 * Mastered words keep their question but are switched off.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, wordId: number, userId?: number|null}} options Word scope.
 * @returns {object|null} Synced question, or null when the word disappeared.
 */
export function syncWordQuizQuestion(database, { childId, wordId, userId = null }) {
  const word = database.prepare(
    `SELECT english_words.*, category.parent_code AS category_parent_code
     FROM english_words
     LEFT JOIN english_word_categories AS category
       ON category.code = english_words.category_code AND category.level = 2
     WHERE english_words.id = ? AND english_words.child_id = ?`
  ).get(wordId, childId);
  if (!word) {
    database.prepare('DELETE FROM quiz_questions WHERE child_id = ? AND english_word_id = ?')
      .run(childId, wordId);
    return null;
  }

  const existing = database.prepare(
    'SELECT * FROM quiz_questions WHERE child_id = ? AND english_word_id = ?'
  ).get(childId, wordId);
  const active = word.status === 'mastered' ? 0 : 1;
  const siblings = database.prepare(
    `SELECT english_words.id, english_words.word, english_words.meaning,
            english_words.category_code, category.parent_code AS category_parent_code
     FROM english_words
     LEFT JOIN english_word_categories AS category
       ON category.code = english_words.category_code AND category.level = 2
     WHERE english_words.child_id = ?
     ORDER BY english_words.id
     LIMIT 200`
  ).all(childId);
  const draft = buildWordQuestion({ word, siblings });
  const explanation = [word.example, word.example_translation].filter(Boolean).join(' — ');
  const now = new Date().toISOString();

  const optionsJson = JSON.stringify(draft.options);
  const unchanged = existing
    && existing.type === draft.type
    && existing.stem === draft.stem
    && existing.options_json === optionsJson
    && existing.answer === draft.answer
    && existing.explanation === explanation
    && existing.active === active;
  if (unchanged) {
    return toQuizQuestionJson(existing);
  }

  if (existing) {
    database.prepare(`
      UPDATE quiz_questions
      SET type = ?, stem = ?, options_json = ?, answer = ?, explanation = ?, subject = ?,
          active = ?, updated_at = ?, version = version + 1
      WHERE id = ? AND child_id = ?
    `).run(
      draft.type,
      draft.stem,
      JSON.stringify(draft.options),
      draft.answer,
      explanation,
      'english',
      active,
      now,
      existing.id,
      childId
    );
    return toQuizQuestionJson(
      database.prepare('SELECT * FROM quiz_questions WHERE id = ?').get(existing.id)
    );
  }

  const result = database.prepare(`
    INSERT INTO quiz_questions
      (child_id, knowledge_point_id, english_word_id, source, subject, type, stem, options_json,
       answer, explanation, active, client_uuid, created_by, created_at, updated_at, version)
    VALUES (?, NULL, ?, ?, 'english', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `).run(
    childId,
    wordId,
    WORD_QUESTION_SOURCE,
    draft.type,
    draft.stem,
    JSON.stringify(draft.options),
    draft.answer,
    explanation,
    active,
    `wordquiz-${childId}-${wordId}`,
    userId,
    now,
    now
  );

  return toQuizQuestionJson(
    database.prepare('SELECT * FROM quiz_questions WHERE id = ?').get(Number(result.lastInsertRowid))
  );
}

/**
 * Keep the whole word bank in sync with the quiz bank.
 * Cheaper than it looks: words that already have a question are a single indexed lookup.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, userId?: number|null}} options Child scope.
 * @returns {{created: number, updated: number, removed: number}} Sync summary.
 */
export function syncWordQuizQuestions(database, { childId, userId = null }) {
  const words = database.prepare(
    'SELECT id FROM english_words WHERE child_id = ? ORDER BY id'
  ).all(childId);
  const existing = database.prepare(
    'SELECT english_word_id FROM quiz_questions WHERE child_id = ? AND english_word_id IS NOT NULL'
  ).all(childId).map((row) => row.english_word_id);

  const wordIds = new Set(words.map((row) => row.id));
  const stale = existing.filter((id) => !wordIds.has(id));
  for (const id of stale) {
    database.prepare('DELETE FROM quiz_questions WHERE child_id = ? AND english_word_id = ?')
      .run(childId, id);
  }

  let created = 0;
  let updated = 0;
  for (const word of words) {
    const had = existing.includes(word.id);
    syncWordQuizQuestion(database, { childId, wordId: word.id, userId });
    if (had) {
      updated += 1;
    } else {
      created += 1;
    }
  }

  return { created, updated, removed: stale.length };
}
