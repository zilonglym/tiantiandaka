import { AppError } from '../errors.js';
import { addDays, diffDays } from '../lib/date.js';
import { parseInteger } from '../lib/validation.js';
import { writeAudit } from './audit-service.js';

export const DEFAULT_KNOWLEDGE_INTERVALS = [1, 2, 4, 7, 15];
export const DEFAULT_WRONG_QUESTION_INTERVALS = [1, 2, 4, 7, 15, 30];
export const DEFAULT_DAILY_QUIZ_SIZE = 3;
// 与迁移 005 里 review_settings.daily_quiz_size 的 CHECK 保持一致，改这里必须一起改库。
export const MAX_DAILY_QUIZ_SIZE = 30;
export const MAX_MASTERY = 5;

const TARGET_TABLES = {
  knowledge_point: 'knowledge_points',
  wrong_question: 'wrong_questions'
};

/**
 * Parse a comma separated interval list such as "1,2,4,7,15".
 * @param {unknown} value Raw value.
 * @param {number[]} fallback Intervals used when the value is empty.
 * @returns {number[]} Ascending, de-duplicated, positive day counts.
 */
export function parseIntervals(value, fallback = DEFAULT_KNOWLEDGE_INTERVALS) {
  if (value === undefined || value === null || value === '') {
    return [...fallback];
  }
  const source = Array.isArray(value) ? value : String(value).split(',');
  const intervals = source
    .map((item) => Number(String(item).trim()))
    .filter((item) => Number.isInteger(item) && item >= 1 && item <= 365);
  if (!intervals.length) {
    throw new AppError(400, '复习间隔需为 1-365 的整数天', 'INVALID_REVIEW_INTERVALS');
  }
  return [...new Set(intervals)].sort((left, right) => left - right).slice(0, 12);
}

/**
 * Format intervals back into the stored CSV form.
 * @param {number[]} intervals Ascending intervals.
 * @returns {string} Comma separated list.
 */
export function formatIntervals(intervals) {
  return intervals.join(',');
}

function toSettingsJson(row) {
  return {
    knowledgeIntervals: parseIntervals(row.knowledge_intervals, DEFAULT_KNOWLEDGE_INTERVALS),
    wrongQuestionIntervals: parseIntervals(row.wrong_question_intervals, DEFAULT_WRONG_QUESTION_INTERVALS),
    dailyQuizSize: row.daily_quiz_size,
    englishNewPerDay: row.english_new_per_day,
    englishReviewPerDay: row.english_review_per_day,
    updatedAt: row.updated_at,
    version: row.version
  };
}

/**
 * Read review settings for a child, creating defaults on first use.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, userId?: number|null}} options Child scope.
 * @returns {object} Settings in camelCase.
 */
export function getReviewSettings(database, { childId, userId = null }) {
  const existing = database.prepare('SELECT * FROM review_settings WHERE child_id = ?').get(childId);
  if (existing) {
    return toSettingsJson(existing);
  }
  const now = new Date().toISOString();
  database.prepare(`
    INSERT INTO review_settings
      (child_id, knowledge_intervals, wrong_question_intervals, daily_quiz_size,
       english_new_per_day, english_review_per_day, created_by, created_at, updated_at, version)
    VALUES (?, ?, ?, ?, 3, 2, ?, ?, ?, 1)
  `).run(
    childId,
    formatIntervals(DEFAULT_KNOWLEDGE_INTERVALS),
    formatIntervals(DEFAULT_WRONG_QUESTION_INTERVALS),
    DEFAULT_DAILY_QUIZ_SIZE,
    userId,
    now,
    now
  );
  return toSettingsJson(database.prepare('SELECT * FROM review_settings WHERE child_id = ?').get(childId));
}

/**
 * Update review settings for a child.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, patch: object, userId?: number|null}} options Patch payload.
 * @returns {object} Updated settings.
 */
export function updateReviewSettings(database, { childId, patch, userId = null }) {
  const current = getReviewSettings(database, { childId, userId });
  const knowledgeIntervals = patch?.knowledgeIntervals === undefined
    ? current.knowledgeIntervals
    : parseIntervals(patch.knowledgeIntervals, DEFAULT_KNOWLEDGE_INTERVALS);
  const wrongQuestionIntervals = patch?.wrongQuestionIntervals === undefined
    ? current.wrongQuestionIntervals
    : parseIntervals(patch.wrongQuestionIntervals, DEFAULT_WRONG_QUESTION_INTERVALS);
  const dailyQuizSize = patch?.dailyQuizSize === undefined
    ? current.dailyQuizSize
    : parseInteger(patch.dailyQuizSize, {
      field: '每日抽检题数',
      min: 1,
      max: MAX_DAILY_QUIZ_SIZE
    });
  const englishNewPerDay = patch?.englishNewPerDay === undefined
    ? current.englishNewPerDay
    : parseInteger(patch.englishNewPerDay, { field: '每日新词数', min: 0, max: 20 });
  const englishReviewPerDay = patch?.englishReviewPerDay === undefined
    ? current.englishReviewPerDay
    : parseInteger(patch.englishReviewPerDay, { field: '每日复习词数', min: 0, max: 20 });

  const now = new Date().toISOString();
  database.prepare(`
    UPDATE review_settings
    SET knowledge_intervals = ?, wrong_question_intervals = ?, daily_quiz_size = ?,
        english_new_per_day = ?, english_review_per_day = ?, updated_at = ?, version = version + 1
    WHERE child_id = ?
  `).run(
    formatIntervals(knowledgeIntervals),
    formatIntervals(wrongQuestionIntervals),
    dailyQuizSize,
    englishNewPerDay,
    englishReviewPerDay,
    now,
    childId
  );

  writeAudit(database, {
    childId,
    userId,
    action: 'review_settings.updated',
    entityType: 'review_settings',
    entityId: childId,
    detail: { knowledgeIntervals, wrongQuestionIntervals, dailyQuizSize, englishNewPerDay, englishReviewPerDay }
  });

  return toSettingsJson(database.prepare('SELECT * FROM review_settings WHERE child_id = ?').get(childId));
}

/**
 * Pick the interval list that applies to a review target.
 * @param {object} settings Child review settings.
 * @param {'knowledge_point'|'wrong_question'} targetType Target kind.
 * @returns {number[]} Interval days.
 */
export function intervalsFor(settings, targetType) {
  return targetType === 'wrong_question'
    ? settings.wrongQuestionIntervals
    : settings.knowledgeIntervals;
}

/**
 * Create the first pending review entry for a target.
 * A target already scheduled for a future date keeps its existing plan.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, targetType: 'knowledge_point'|'wrong_question', targetId: number, fromDate: string, clientUuid: string, userId?: number|null}} options Schedule payload.
 * @returns {object|null} Created plan row, or null when a pending plan already exists.
 */
export function scheduleFirstReview(database, {
  childId,
  targetType,
  targetId,
  fromDate,
  clientUuid,
  userId = null
}) {
  const pending = database.prepare(`
    SELECT 1 AS found FROM review_plans
    WHERE child_id = ? AND target_type = ? AND target_id = ? AND status = 'pending'
  `).get(childId, targetType, targetId);
  if (pending) {
    return null;
  }

  const settings = getReviewSettings(database, { childId, userId });
  const intervals = intervalsFor(settings, targetType);
  const intervalDays = intervals[0];
  const now = new Date().toISOString();
  const result = database.prepare(`
    INSERT INTO review_plans
      (child_id, target_type, target_id, stage_index, interval_days, due_on, status,
       client_uuid, created_by, created_at, updated_at, version)
    VALUES (?, ?, ?, 0, ?, ?, 'pending', ?, ?, ?, ?, 1)
  `).run(
    childId,
    targetType,
    targetId,
    intervalDays,
    addDays(fromDate, intervalDays),
    clientUuid,
    userId,
    now,
    now
  );
  return database.prepare('SELECT * FROM review_plans WHERE id = ?').get(Number(result.lastInsertRowid));
}

/**
 * Cancel pending reviews for a target that no longer exists.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, targetType: string, targetId: number}} options Target scope.
 * @returns {number} Removed row count.
 */
export function clearPendingReviews(database, { childId, targetType, targetId }) {
  const result = database.prepare(`
    DELETE FROM review_plans
    WHERE child_id = ? AND target_type = ? AND target_id = ? AND status = 'pending'
  `).run(childId, targetType, targetId);
  return result.changes;
}

function masteryDelta(result) {
  if (result === 'recalled') {
    return 1;
  }
  if (result === 'forgot') {
    return -2;
  }
  return 0;
}

/**
 * Apply a review outcome to the target's mastery score.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, plan: object, result: 'recalled'|'partial'|'forgot', date: string}} options Outcome payload.
 * @returns {void}
 */
function applyMastery(database, { childId, plan, result, date }) {
  const table = TARGET_TABLES[plan.target_type];
  if (!table) {
    return;
  }
  const delta = masteryDelta(result);
  database.prepare(`
    UPDATE ${table}
    SET mastery = MAX(0, MIN(${MAX_MASTERY}, mastery + ?)),
        last_reviewed_on = ?,
        updated_at = ?,
        version = version + 1
    WHERE id = ? AND child_id = ?
  `).run(delta, date, new Date().toISOString(), plan.target_id, childId);
}

/**
 * Complete a due review, advance its interval and schedule the next one.
 *
 * Interval progression: 记住了 → 下一档间隔；模糊 → 保持当前档；忘了 → 回到第一档（1 天后重来）。
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, planId: number, result: 'recalled'|'partial'|'forgot', date: string, clientUuid: string, version?: number, userId?: number|null}} options Completion payload.
 * @returns {{plan: object, nextPlan: object|null, mastery: number|null}} Updated state.
 */
export function completeReview(database, {
  childId,
  planId,
  result,
  date,
  clientUuid,
  version,
  userId = null
}) {
  const plan = database.prepare('SELECT * FROM review_plans WHERE id = ? AND child_id = ?').get(planId, childId);
  if (!plan) {
    throw new AppError(404, '复习计划不存在', 'REVIEW_NOT_FOUND');
  }
  if (plan.status !== 'pending') {
    throw new AppError(400, '该复习已完成', 'REVIEW_ALREADY_DONE');
  }
  if (version !== undefined && version !== null && version !== plan.version) {
    throw new AppError(409, '复习计划已在其他设备更新', 'VERSION_CONFLICT', { plan });
  }

  const settings = getReviewSettings(database, { childId, userId });
  const intervals = intervalsFor(settings, plan.target_type);
  const now = new Date().toISOString();

  let nextStage = plan.stage_index;
  if (result === 'recalled') {
    nextStage = Math.min(plan.stage_index + 1, intervals.length - 1);
  } else if (result === 'forgot') {
    nextStage = 0;
  }
  const nextInterval = intervals[nextStage] ?? intervals[0];

  database.prepare(`
    UPDATE review_plans
    SET status = 'done', result = ?, reviewed_at = ?, updated_at = ?, version = version + 1
    WHERE id = ? AND child_id = ?
  `).run(result, now, now, planId, childId);

  applyMastery(database, { childId, plan, result, date });

  const nextDue = addDays(date, nextInterval);
  let nextPlan = null;
  const targetStillActive = database.prepare(
    `SELECT 1 AS found FROM ${TARGET_TABLES[plan.target_type]} WHERE id = ? AND child_id = ?`
  ).get(plan.target_id, childId);
  if (targetStillActive) {
    const inserted = database.prepare(`
      INSERT INTO review_plans
        (child_id, target_type, target_id, stage_index, interval_days, due_on, status,
         client_uuid, created_by, created_at, updated_at, version)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, 1)
    `).run(
      childId,
      plan.target_type,
      plan.target_id,
      nextStage,
      nextInterval,
      nextDue,
      clientUuid,
      userId,
      now,
      now
    );
    nextPlan = database.prepare('SELECT * FROM review_plans WHERE id = ?').get(Number(inserted.lastInsertRowid));
  }

  writeAudit(database, {
    childId,
    userId,
    action: 'review.completed',
    entityType: 'review_plan',
    entityId: planId,
    detail: { targetType: plan.target_type, targetId: plan.target_id, result, nextDue }
  });

  const masteryRow = database.prepare(
    `SELECT mastery FROM ${TARGET_TABLES[plan.target_type]} WHERE id = ? AND child_id = ?`
  ).get(plan.target_id, childId);

  return {
    plan: toReviewRowJson(database.prepare('SELECT * FROM review_plans WHERE id = ?').get(planId)),
    nextPlan: nextPlan ? toReviewRowJson(nextPlan) : null,
    mastery: masteryRow ? masteryRow.mastery : null
  };
}

/**
 * Skip a pending review without touching mastery (家长请假/暂停场景).
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, planId: number, userId?: number|null}} options Skip payload.
 * @returns {object} Updated plan.
 */
export function skipReview(database, { childId, planId, userId = null }) {
  const now = new Date().toISOString();
  const result = database.prepare(`
    UPDATE review_plans
    SET status = 'skipped', reviewed_at = ?, updated_at = ?, version = version + 1
    WHERE id = ? AND child_id = ? AND status = 'pending'
  `).run(now, now, planId, childId);
  if (!result.changes) {
    throw new AppError(404, '没有可跳过的复习计划', 'REVIEW_NOT_FOUND');
  }
  writeAudit(database, {
    childId,
    userId,
    action: 'review.skipped',
    entityType: 'review_plan',
    entityId: planId
  });
  return toReviewRowJson(database.prepare('SELECT * FROM review_plans WHERE id = ?').get(planId));
}

/**
 * Convert a review_plans row into the API representation.
 * @param {object} row Raw database row.
 * @returns {object} Review plan in camelCase.
 */
export function toReviewRowJson(row) {
  return {
    id: row.id,
    targetType: row.target_type,
    targetId: row.target_id,
    stageIndex: row.stage_index,
    intervalDays: row.interval_days,
    dueOn: row.due_on,
    status: row.status,
    result: row.result,
    reviewedAt: row.reviewed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version
  };
}

/**
 * List pending reviews due on or before a date, joined with their target details.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, date: string, limit?: number}} options Query scope.
 * @returns {object[]} Due items ordered by most overdue first.
 */
export function listDueReviews(database, { childId, date, limit = 100 }) {
  const rows = database.prepare(`
    SELECT rp.*, kp.title AS kp_title, kp.subject AS kp_subject, kp.unit AS kp_unit,
           kp.content AS kp_content, kp.mastery AS kp_mastery,
           wq.question AS wq_question, wq.answer AS wq_answer, wq.subject AS wq_subject,
           wq.mastery AS wq_mastery, wq.wrong_count AS wq_wrong_count
    FROM review_plans rp
    LEFT JOIN knowledge_points kp
      ON rp.target_type = 'knowledge_point' AND kp.id = rp.target_id AND kp.child_id = rp.child_id
    LEFT JOIN wrong_questions wq
      ON rp.target_type = 'wrong_question' AND wq.id = rp.target_id AND wq.child_id = rp.child_id
    WHERE rp.child_id = ? AND rp.status = 'pending' AND rp.due_on <= ?
    ORDER BY rp.due_on, rp.id
    LIMIT ?
  `).all(childId, date, limit);

  return rows
    .filter((row) => (row.target_type === 'knowledge_point' ? row.kp_title !== null : row.wq_question !== null))
    .map((row) => ({
      ...toReviewRowJson(row),
      overdueDays: Math.max(0, diffDays(row.due_on, date)),
      target: row.target_type === 'knowledge_point'
        ? {
          title: row.kp_title,
          subject: row.kp_subject,
          unit: row.kp_unit,
          content: row.kp_content,
          mastery: row.kp_mastery
        }
        : {
          question: row.wq_question,
          answer: row.wq_answer,
          subject: row.wq_subject,
          mastery: row.wq_mastery,
          wrongCount: row.wq_wrong_count
        }
    }));
}

/**
 * Count pending / overdue / completed reviews for a date.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, date: string}} options Query scope.
 * @returns {{due: number, overdue: number, completedToday: number, upcoming: number}} Summary counts.
 */
export function getReviewSummary(database, { childId, date }) {
  const due = database.prepare(`
    SELECT COUNT(*) AS count FROM review_plans
    WHERE child_id = ? AND status = 'pending' AND due_on <= ?
  `).get(childId, date).count;
  const overdue = database.prepare(`
    SELECT COUNT(*) AS count FROM review_plans
    WHERE child_id = ? AND status = 'pending' AND due_on < ?
  `).get(childId, date).count;
  const completedToday = database.prepare(`
    SELECT COUNT(*) AS count FROM review_plans
    WHERE child_id = ? AND status = 'done' AND substr(reviewed_at, 1, 10) = ?
  `).get(childId, date).count;
  const upcoming = database.prepare(`
    SELECT COUNT(*) AS count FROM review_plans
    WHERE child_id = ? AND status = 'pending' AND due_on > ?
  `).get(childId, date).count;

  return { due, overdue, completedToday, upcoming };
}

/**
 * Forgetting risk score: overdue days, wrong answers, low mastery and time since last review.
 * @param {{overdueDays?: number, wrongCount?: number, mastery?: number, daysSinceReview?: number}} input Signals.
 * @returns {number} Higher means more likely forgotten.
 */
export function computeForgettingRisk({ overdueDays = 0, wrongCount = 0, mastery = 3, daysSinceReview = 0 }) {
  const masteryGap = Math.max(0, MAX_MASTERY - mastery);
  return overdueDays * 3 + wrongCount * 2 + masteryGap * 2 + Math.min(daysSinceReview, 30);
}

/**
 * List completed review counts per day, for charts.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, from: string, to: string}} options Range scope.
 * @returns {object[]} One row per day with done/skipped counts.
 */
export function listReviewTrend(database, { childId, from, to }) {
  return database.prepare(`
    SELECT substr(reviewed_at, 1, 10) AS date,
           SUM(CASE WHEN status = 'done' AND result = 'recalled' THEN 1 ELSE 0 END) AS recalled,
           SUM(CASE WHEN status = 'done' AND result = 'partial' THEN 1 ELSE 0 END) AS partial,
           SUM(CASE WHEN status = 'done' AND result = 'forgot' THEN 1 ELSE 0 END) AS forgot,
           SUM(CASE WHEN status = 'skipped' THEN 1 ELSE 0 END) AS skipped
    FROM review_plans
    WHERE child_id = ? AND reviewed_at IS NOT NULL
      AND substr(reviewed_at, 1, 10) BETWEEN ? AND ?
    GROUP BY substr(reviewed_at, 1, 10)
    ORDER BY date
  `).all(childId, from, to).map((row) => ({
    date: row.date,
    recalled: row.recalled,
    partial: row.partial,
    forgot: row.forgot,
    skipped: row.skipped,
    total: row.recalled + row.partial + row.forgot + row.skipped
  }));
}
