import { AppError, conflictError } from '../errors.js';
import { localDateString } from '../lib/date.js';
import {
  parseClientUuid,
  parseDate,
  parseInteger,
  parseOptionalDate,
  parseRequiredText,
  parseSubjectKey,
  parseText
} from '../lib/validation.js';
import { writeAudit } from './audit-service.js';
import { deleteAttachmentsForOwner } from './attachment-service.js';
import {
  MAX_MASTERY,
  clearPendingReviews,
  scheduleFirstReview,
  toReviewRowJson
} from './review-service.js';

const KNOWLEDGE_STATUSES = new Set(['learning', 'mastered', 'archived']);
const WRONG_QUESTION_STATUSES = new Set(['open', 'redoing', 'mastered']);

function parseStatus(value, allowed, defaultValue) {
  if (value === undefined || value === null || value === '') {
    return defaultValue;
  }
  if (typeof value !== 'string' || !allowed.has(value)) {
    throw new AppError(400, `状态须为 ${[...allowed].join(' / ')}`, 'INVALID_STATUS');
  }
  return value;
}

/**
 * Convert a knowledge_points row into the API representation.
 * @param {object} row Raw database row.
 * @returns {object} Knowledge point in camelCase.
 */
export function toKnowledgePointJson(row) {
  return {
    id: row.id,
    subject: row.subject,
    unit: row.unit,
    title: row.title,
    content: row.content,
    mastery: row.mastery,
    status: row.status,
    firstLearnedOn: row.first_learned_on,
    lastReviewedOn: row.last_reviewed_on,
    clientUuid: row.client_uuid,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version
  };
}

/**
 * List knowledge points for a child.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, subject?: string, status?: string, query?: string}} options Filter scope.
 * @returns {object[]} Knowledge points ordered by subject and recency.
 */
export function listKnowledgePoints(database, { childId, subject, status, query }) {
  let sql = 'SELECT * FROM knowledge_points WHERE child_id = ?';
  const params = [childId];
  if (subject) {
    sql += ' AND subject = ?';
    params.push(subject);
  }
  if (status) {
    sql += ' AND status = ?';
    params.push(status);
  }
  if (query) {
    sql += ' AND (title LIKE ? OR content LIKE ? OR unit LIKE ?)';
    const like = `%${query}%`;
    params.push(like, like, like);
  }
  sql += " ORDER BY CASE status WHEN 'learning' THEN 0 WHEN 'mastered' THEN 1 ELSE 2 END, updated_at DESC LIMIT 300";
  const rows = database.prepare(sql).all(...params);
  const scheduleByTarget = buildPendingScheduleMap(database, childId, 'knowledge_point', rows.map((row) => row.id));
  return rows.map((row) => ({
    ...toKnowledgePointJson(row),
    nextReviewOn: scheduleByTarget.get(row.id)?.dueOn ?? null,
    reviewStage: scheduleByTarget.get(row.id)?.stageIndex ?? null
  }));
}

function buildPendingScheduleMap(database, childId, targetType, targetIds) {
  if (!targetIds.length) {
    return new Map();
  }
  const placeholders = targetIds.map(() => '?').join(',');
  const rows = database.prepare(`
    SELECT target_id, due_on, stage_index FROM review_plans
    WHERE child_id = ? AND target_type = ? AND status = 'pending' AND target_id IN (${placeholders})
    ORDER BY due_on
  `).all(childId, targetType, ...targetIds);
  const map = new Map();
  for (const row of rows) {
    if (!map.has(row.target_id)) {
      map.set(row.target_id, { dueOn: row.due_on, stageIndex: row.stage_index });
    }
  }
  return map;
}

/**
 * Create a knowledge point and put it on the review calendar.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {object} payload Create payload.
 * @returns {object} Created knowledge point with its first review plan.
 */
export function createKnowledgePoint(database, {
  childId,
  subject,
  unit,
  title,
  content,
  mastery,
  status,
  firstLearnedOn,
  clientUuid,
  userId = null
}) {
  const cleanSubject = parseSubjectKey(subject);
  const cleanTitle = parseRequiredText(title, { field: '知识点标题', maxLength: 120 });
  const cleanUnit = parseText(unit, { field: '单元', maxLength: 60 });
  const cleanContent = parseText(content, { field: '知识点内容', maxLength: 2000 });
  const cleanMastery = parseInteger(mastery ?? 3, { field: '掌握度', min: 0, max: MAX_MASTERY });
  const cleanStatus = parseStatus(status, KNOWLEDGE_STATUSES, 'learning');
  const learnedOn = parseOptionalDate(firstLearnedOn, '首次学习日') ?? localDateString();
  const key = parseClientUuid(clientUuid);

  const duplicate = database.prepare(
    'SELECT * FROM knowledge_points WHERE child_id = ? AND client_uuid = ?'
  ).get(childId, key);
  if (duplicate) {
    return { knowledgePoint: toKnowledgePointJson(duplicate), reviewPlan: null, duplicate: true };
  }

  const now = new Date().toISOString();
  const created = database.transaction(() => {
    const result = database.prepare(`
      INSERT INTO knowledge_points
        (child_id, subject, unit, title, content, mastery, status, first_learned_on,
         client_uuid, created_by, created_at, updated_at, version)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `).run(
      childId,
      cleanSubject,
      cleanUnit,
      cleanTitle,
      cleanContent,
      cleanMastery,
      cleanStatus,
      learnedOn,
      key,
      userId,
      now,
      now
    );
    const knowledgePointId = Number(result.lastInsertRowid);
    const plan = scheduleFirstReview(database, {
      childId,
      targetType: 'knowledge_point',
      targetId: knowledgePointId,
      fromDate: learnedOn,
      clientUuid: `${key}-rp1`,
      userId
    });
    return { knowledgePointId, plan };
  })();

  writeAudit(database, {
    childId,
    userId,
    action: 'knowledge_point.created',
    entityType: 'knowledge_point',
    entityId: created.knowledgePointId,
    detail: { subject: cleanSubject, title: cleanTitle }
  });

  return {
    knowledgePoint: toKnowledgePointJson(
      database.prepare('SELECT * FROM knowledge_points WHERE id = ?').get(created.knowledgePointId)
    ),
    reviewPlan: created.plan ? toReviewRowJson(created.plan) : null,
    duplicate: false
  };
}

/**
 * Update a knowledge point.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, knowledgePointId: number, patch: object, userId?: number|null}} options Update payload.
 * @returns {object} Updated knowledge point.
 */
export function updateKnowledgePoint(database, { childId, knowledgePointId, patch, userId = null }) {
  const existing = database.prepare(
    'SELECT * FROM knowledge_points WHERE id = ? AND child_id = ?'
  ).get(knowledgePointId, childId);
  if (!existing) {
    throw new AppError(404, '知识点不存在', 'KNOWLEDGE_POINT_NOT_FOUND');
  }
  if (patch?.version !== undefined && patch.version !== existing.version) {
    throw conflictError('知识点已在其他设备更新，已为你载入最新内容', {
      knowledgePoint: toKnowledgePointJson(existing)
    });
  }

  const subject = patch?.subject === undefined ? existing.subject : parseSubjectKey(patch.subject);
  const title = patch?.title === undefined
    ? existing.title
    : parseRequiredText(patch.title, { field: '知识点标题', maxLength: 120 });
  const unit = patch?.unit === undefined ? existing.unit : parseText(patch.unit, { field: '单元', maxLength: 60 });
  const content = patch?.content === undefined
    ? existing.content
    : parseText(patch.content, { field: '知识点内容', maxLength: 2000 });
  const mastery = patch?.mastery === undefined
    ? existing.mastery
    : parseInteger(patch.mastery, { field: '掌握度', min: 0, max: MAX_MASTERY });
  const status = parseStatus(patch?.status, KNOWLEDGE_STATUSES, existing.status);
  const firstLearnedOn = patch?.firstLearnedOn === undefined
    ? existing.first_learned_on
    : parseDate(patch.firstLearnedOn, '首次学习日');

  const now = new Date().toISOString();
  database.prepare(`
    UPDATE knowledge_points
    SET subject = ?, unit = ?, title = ?, content = ?, mastery = ?, status = ?,
        first_learned_on = ?, updated_at = ?, version = version + 1
    WHERE id = ? AND child_id = ?
  `).run(subject, unit, title, content, mastery, status, firstLearnedOn, now, knowledgePointId, childId);

  if (status === 'archived') {
    clearPendingReviews(database, { childId, targetType: 'knowledge_point', targetId: knowledgePointId });
  }

  writeAudit(database, {
    childId,
    userId,
    action: 'knowledge_point.updated',
    entityType: 'knowledge_point',
    entityId: knowledgePointId,
    detail: { status, mastery }
  });

  return toKnowledgePointJson(
    database.prepare('SELECT * FROM knowledge_points WHERE id = ?').get(knowledgePointId)
  );
}

/**
 * Delete a knowledge point together with its review plans and attachments.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, knowledgePointId: number, uploadsPath: string, userId?: number|null}} options Delete scope.
 * @returns {Promise<null>} Resolves when deleted.
 */
export async function deleteKnowledgePoint(database, { childId, knowledgePointId, userId = null }) {
  const existing = database.prepare(
    'SELECT * FROM knowledge_points WHERE id = ? AND child_id = ?'
  ).get(knowledgePointId, childId);
  if (!existing) {
    throw new AppError(404, '知识点不存在', 'KNOWLEDGE_POINT_NOT_FOUND');
  }
  database.prepare('DELETE FROM review_plans WHERE child_id = ? AND target_type = ? AND target_id = ?')
    .run(childId, 'knowledge_point', knowledgePointId);
  database.prepare('UPDATE wrong_questions SET knowledge_point_id = NULL WHERE child_id = ? AND knowledge_point_id = ?')
    .run(childId, knowledgePointId);
  database.prepare('DELETE FROM knowledge_points WHERE id = ? AND child_id = ?').run(knowledgePointId, childId);
  writeAudit(database, {
    childId,
    userId,
    action: 'knowledge_point.deleted',
    entityType: 'knowledge_point',
    entityId: knowledgePointId,
    detail: { title: existing.title }
  });
  return null;
}

/**
 * Convert a wrong_questions row into the API representation.
 * @param {object} row Raw database row.
 * @returns {object} Wrong question in camelCase.
 */
export function toWrongQuestionJson(row) {
  return {
    id: row.id,
    knowledgePointId: row.knowledge_point_id,
    subject: row.subject,
    question: row.question,
    answer: row.answer,
    analysis: row.analysis,
    reason: row.reason,
    status: row.status,
    mastery: row.mastery,
    wrongCount: row.wrong_count,
    lastWrongOn: row.last_wrong_on,
    clientUuid: row.client_uuid,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version
  };
}

/**
 * List wrong questions for a child.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, status?: string, subject?: string}} options Filter scope.
 * @returns {object[]} Wrong questions with next review dates.
 */
export function listWrongQuestions(database, { childId, status, subject }) {
  let sql = 'SELECT * FROM wrong_questions WHERE child_id = ?';
  const params = [childId];
  if (status) {
    sql += ' AND status = ?';
    params.push(status);
  }
  if (subject) {
    sql += ' AND subject = ?';
    params.push(subject);
  }
  sql += " ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'redoing' THEN 1 ELSE 2 END, updated_at DESC LIMIT 300";
  const rows = database.prepare(sql).all(...params);
  const scheduleByTarget = buildPendingScheduleMap(database, childId, 'wrong_question', rows.map((row) => row.id));
  return rows.map((row) => ({
    ...toWrongQuestionJson(row),
    nextReviewOn: scheduleByTarget.get(row.id)?.dueOn ?? null,
    reviewStage: scheduleByTarget.get(row.id)?.stageIndex ?? null
  }));
}

/**
 * Create a wrong question and schedule its first review on the wrong-question curve.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {object} payload Create payload.
 * @returns {object} Created wrong question with its first review plan.
 */
export function createWrongQuestion(database, {
  childId,
  subject,
  knowledgePointId = null,
  question,
  answer,
  analysis,
  reason,
  status,
  mastery,
  wrongOn,
  clientUuid,
  userId = null
}) {
  const cleanSubject = parseSubjectKey(subject);
  const cleanQuestion = parseRequiredText(question, { field: '题目', maxLength: 2000 });
  const cleanAnswer = parseText(answer, { field: '答案', maxLength: 2000 });
  const cleanAnalysis = parseText(analysis, { field: '解析', maxLength: 2000 });
  const cleanReason = parseText(reason, { field: '错误原因', maxLength: 500 });
  const cleanStatus = parseStatus(status, WRONG_QUESTION_STATUSES, 'open');
  const cleanMastery = parseInteger(mastery ?? 2, { field: '掌握度', min: 0, max: MAX_MASTERY });
  const wrongOnDate = parseOptionalDate(wrongOn, '错误日期') ?? localDateString();
  const key = parseClientUuid(clientUuid);

  const duplicate = database.prepare(
    'SELECT * FROM wrong_questions WHERE child_id = ? AND client_uuid = ?'
  ).get(childId, key);
  if (duplicate) {
    return { wrongQuestion: toWrongQuestionJson(duplicate), reviewPlan: null, duplicate: true };
  }

  const linkedKnowledgePoint = resolveKnowledgePoint(database, { childId, knowledgePointId });

  const now = new Date().toISOString();
  const created = database.transaction(() => {
    const result = database.prepare(`
      INSERT INTO wrong_questions
        (child_id, knowledge_point_id, subject, question, answer, analysis, reason, status,
         mastery, wrong_count, last_wrong_on, client_uuid, created_by, created_at, updated_at, version)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, 1)
    `).run(
      childId,
      linkedKnowledgePoint,
      cleanSubject,
      cleanQuestion,
      cleanAnswer,
      cleanAnalysis,
      cleanReason,
      cleanStatus,
      cleanMastery,
      wrongOnDate,
      key,
      userId,
      now,
      now
    );
    const wrongQuestionId = Number(result.lastInsertRowid);
    const plan = scheduleFirstReview(database, {
      childId,
      targetType: 'wrong_question',
      targetId: wrongQuestionId,
      fromDate: wrongOnDate,
      clientUuid: `${key}-rp1`,
      userId
    });
    return { wrongQuestionId, plan };
  })();

  writeAudit(database, {
    childId,
    userId,
    action: 'wrong_question.created',
    entityType: 'wrong_question',
    entityId: created.wrongQuestionId,
    detail: { subject: cleanSubject, status: cleanStatus }
  });

  return {
    wrongQuestion: toWrongQuestionJson(
      database.prepare('SELECT * FROM wrong_questions WHERE id = ?').get(created.wrongQuestionId)
    ),
    reviewPlan: created.plan ? toReviewRowJson(created.plan) : null,
    duplicate: false
  };
}

function resolveKnowledgePoint(database, { childId, knowledgePointId }) {
  if (knowledgePointId === undefined || knowledgePointId === null || knowledgePointId === '') {
    return null;
  }
  const id = parseInteger(knowledgePointId, { field: '知识点 ID', min: 1 });
  const found = database.prepare('SELECT id FROM knowledge_points WHERE id = ? AND child_id = ?')
    .get(id, childId);
  if (!found) {
    throw new AppError(404, '关联的知识点不存在', 'KNOWLEDGE_POINT_NOT_FOUND');
  }
  return id;
}

/**
 * Update a wrong question, including its mastery status.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, wrongQuestionId: number, patch: object, userId?: number|null}} options Update payload.
 * @returns {object} Updated wrong question.
 */
export function updateWrongQuestion(database, { childId, wrongQuestionId, patch, userId = null }) {
  const existing = database.prepare(
    'SELECT * FROM wrong_questions WHERE id = ? AND child_id = ?'
  ).get(wrongQuestionId, childId);
  if (!existing) {
    throw new AppError(404, '错题不存在', 'WRONG_QUESTION_NOT_FOUND');
  }
  if (patch?.version !== undefined && patch.version !== existing.version) {
    throw conflictError('错题已在其他设备更新，已为你载入最新内容', {
      wrongQuestion: toWrongQuestionJson(existing)
    });
  }

  const subject = patch?.subject === undefined ? existing.subject : parseSubjectKey(patch.subject);
  const question = patch?.question === undefined
    ? existing.question
    : parseRequiredText(patch.question, { field: '题目', maxLength: 2000 });
  const answer = patch?.answer === undefined ? existing.answer : parseText(patch.answer, { field: '答案', maxLength: 2000 });
  const analysis = patch?.analysis === undefined
    ? existing.analysis
    : parseText(patch.analysis, { field: '解析', maxLength: 2000 });
  const reason = patch?.reason === undefined
    ? existing.reason
    : parseText(patch.reason, { field: '错误原因', maxLength: 500 });
  const status = parseStatus(patch?.status, WRONG_QUESTION_STATUSES, existing.status);
  const mastery = patch?.mastery === undefined
    ? existing.mastery
    : parseInteger(patch.mastery, { field: '掌握度', min: 0, max: MAX_MASTERY });
  const knowledgePointId = patch?.knowledgePointId === undefined
    ? existing.knowledge_point_id
    : resolveKnowledgePoint(database, { childId, knowledgePointId: patch.knowledgePointId });
  const wrongCount = patch?.incrementWrongCount
    ? existing.wrong_count + 1
    : existing.wrong_count;

  const now = new Date().toISOString();
  database.prepare(`
    UPDATE wrong_questions
    SET subject = ?, question = ?, answer = ?, analysis = ?, reason = ?, status = ?,
        mastery = ?, wrong_count = ?, knowledge_point_id = ?, updated_at = ?, version = version + 1
    WHERE id = ? AND child_id = ?
  `).run(
    subject,
    question,
    answer,
    analysis,
    reason,
    status,
    mastery,
    wrongCount,
    knowledgePointId,
    now,
    wrongQuestionId,
    childId
  );

  if (status === 'mastered') {
    clearPendingReviews(database, { childId, targetType: 'wrong_question', targetId: wrongQuestionId });
  }

  writeAudit(database, {
    childId,
    userId,
    action: 'wrong_question.updated',
    entityType: 'wrong_question',
    entityId: wrongQuestionId,
    detail: { status, mastery, wrongCount }
  });

  return toWrongQuestionJson(
    database.prepare('SELECT * FROM wrong_questions WHERE id = ?').get(wrongQuestionId)
  );
}

/**
 * Delete a wrong question with its review plans and attachments.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, wrongQuestionId: number, uploadsPath: string, userId?: number|null}} options Delete scope.
 * @returns {Promise<null>} Resolves when deleted.
 */
export async function deleteWrongQuestion(database, { childId, wrongQuestionId, uploadsPath, userId = null }) {
  const existing = database.prepare(
    'SELECT * FROM wrong_questions WHERE id = ? AND child_id = ?'
  ).get(wrongQuestionId, childId);
  if (!existing) {
    throw new AppError(404, '错题不存在', 'WRONG_QUESTION_NOT_FOUND');
  }
  database.prepare('DELETE FROM review_plans WHERE child_id = ? AND target_type = ? AND target_id = ?')
    .run(childId, 'wrong_question', wrongQuestionId);
  await deleteAttachmentsForOwner(database, {
    childId,
    ownerType: 'wrong_question',
    ownerId: wrongQuestionId,
    uploadsPath,
    userId
  });
  database.prepare('DELETE FROM wrong_questions WHERE id = ? AND child_id = ?').run(wrongQuestionId, childId);
  writeAudit(database, {
    childId,
    userId,
    action: 'wrong_question.deleted',
    entityType: 'wrong_question',
    entityId: wrongQuestionId
  });
  return null;
}
