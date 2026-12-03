import { AppError } from '../errors.js';
import {
  parseClientUuid,
  parseDate,
  parseInteger,
  parseRequiredText,
  parseSubjectKey,
  parseText
} from '../lib/validation.js';
import { writeAudit } from './audit-service.js';

const MAX_PLAN_TASKS = 12;

function toPlanJson(row) {
  let tasks = [];
  try {
    const parsed = JSON.parse(row.tasks_json ?? '[]');
    tasks = Array.isArray(parsed) ? parsed : [];
  } catch {
    tasks = [];
  }
  return {
    id: row.id,
    subject: row.subject,
    grade: row.grade,
    textbook: row.textbook,
    unit: row.unit,
    lesson: row.lesson,
    objectives: row.objectives,
    tasks,
    planDate: row.plan_date,
    status: row.status,
    clientUuid: row.client_uuid,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version
  };
}

/**
 * Validate the structured task list of a preview plan.
 * @param {unknown} value Candidate list.
 * @returns {{title: string, minutes: number}[]} Normalized tasks.
 */
export function parsePlanTasks(value) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new AppError(400, '预习计划至少需要一个步骤', 'INVALID_PREVIEW_TASKS');
  }
  if (value.length > MAX_PLAN_TASKS) {
    throw new AppError(400, `预习步骤不能超过 ${MAX_PLAN_TASKS} 条`, 'INVALID_PREVIEW_TASKS');
  }
  return value.map((item, index) => {
    const title = parseRequiredText(item?.title, { field: `步骤 ${index + 1} 标题`, maxLength: 80 });
    const minutes = parseInteger(item?.minutes ?? 10, { field: `步骤 ${index + 1} 用时`, min: 1, max: 180 });
    return { title, minutes };
  });
}

/**
 * List preview plans in a date range.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, from: string, to: string}} options Range scope.
 * @returns {object[]} Plans ordered by plan date descending.
 */
export function listPreviewPlans(database, { childId, from, to }) {
  return database.prepare(`
    SELECT * FROM preview_plans
    WHERE child_id = ? AND plan_date BETWEEN ? AND ?
    ORDER BY plan_date DESC, id DESC
  `).all(childId, from, to).map(toPlanJson);
}

/**
 * Create a structured preview plan (人工结构化课本目录后录入，不做 OCR 识别).
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {object} payload Create payload.
 * @returns {{plan: object, duplicate: boolean}} Created plan.
 */
export function createPreviewPlan(database, {
  childId,
  subject,
  grade,
  textbook,
  unit,
  lesson,
  objectives,
  tasks,
  planDate,
  clientUuid,
  userId = null
}) {
  const cleanSubject = parseSubjectKey(subject);
  const cleanLesson = parseRequiredText(lesson, { field: '课文/课次', maxLength: 120 });
  const cleanTasks = parsePlanTasks(tasks);
  const cleanDate = parseDate(planDate, '计划日期');
  const key = parseClientUuid(clientUuid);

  const duplicate = database.prepare(
    'SELECT * FROM preview_plans WHERE child_id = ? AND client_uuid = ?'
  ).get(childId, key);
  if (duplicate) {
    return { plan: toPlanJson(duplicate), duplicate: true };
  }

  const now = new Date().toISOString();
  const result = database.prepare(`
    INSERT INTO preview_plans
      (child_id, subject, grade, textbook, unit, lesson, objectives, tasks_json, plan_date,
       status, client_uuid, created_by, created_at, updated_at, version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, 1)
  `).run(
    childId,
    cleanSubject,
    parseText(grade, { field: '年级', maxLength: 40 }),
    parseText(textbook, { field: '教材版本', maxLength: 40 }),
    parseText(unit, { field: '单元', maxLength: 60 }),
    cleanLesson,
    parseText(objectives, { field: '预习目标', maxLength: 1000 }),
    JSON.stringify(cleanTasks),
    cleanDate,
    key,
    userId,
    now,
    now
  );

  writeAudit(database, {
    childId,
    userId,
    action: 'preview_plan.created',
    entityType: 'preview_plan',
    entityId: Number(result.lastInsertRowid),
    detail: { subject: cleanSubject, lesson: cleanLesson, steps: cleanTasks.length }
  });

  return {
    plan: toPlanJson(database.prepare('SELECT * FROM preview_plans WHERE id = ?').get(Number(result.lastInsertRowid))),
    duplicate: false
  };
}

/**
 * Update a preview plan.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, planId: number, patch: object, userId?: number|null}} options Update payload.
 * @returns {object} Updated plan.
 */
export function updatePreviewPlan(database, { childId, planId, patch, userId = null }) {
  const existing = database.prepare(
    'SELECT * FROM preview_plans WHERE id = ? AND child_id = ?'
  ).get(planId, childId);
  if (!existing) {
    throw new AppError(404, '预习计划不存在', 'PREVIEW_PLAN_NOT_FOUND');
  }
  const tasks = patch?.tasks === undefined ? JSON.parse(existing.tasks_json ?? '[]') : parsePlanTasks(patch.tasks);
  const lesson = patch?.lesson === undefined
    ? existing.lesson
    : parseRequiredText(patch.lesson, { field: '课文/课次', maxLength: 120 });
  const planDate = patch?.planDate === undefined ? existing.plan_date : parseDate(patch.planDate, '计划日期');

  const now = new Date().toISOString();
  database.prepare(`
    UPDATE preview_plans
    SET subject = ?, grade = ?, textbook = ?, unit = ?, lesson = ?, objectives = ?,
        tasks_json = ?, plan_date = ?, updated_at = ?, version = version + 1
    WHERE id = ? AND child_id = ?
  `).run(
    patch?.subject === undefined ? existing.subject : parseSubjectKey(patch.subject),
    patch?.grade === undefined ? existing.grade : parseText(patch.grade, { field: '年级', maxLength: 40 }),
    patch?.textbook === undefined ? existing.textbook : parseText(patch.textbook, { field: '教材版本', maxLength: 40 }),
    patch?.unit === undefined ? existing.unit : parseText(patch.unit, { field: '单元', maxLength: 60 }),
    lesson,
    patch?.objectives === undefined
      ? existing.objectives
      : parseText(patch.objectives, { field: '预习目标', maxLength: 1000 }),
    JSON.stringify(tasks),
    planDate,
    now,
    planId,
    childId
  );

  writeAudit(database, {
    childId,
    userId,
    action: 'preview_plan.updated',
    entityType: 'preview_plan',
    entityId: planId
  });

  return toPlanJson(database.prepare('SELECT * FROM preview_plans WHERE id = ?').get(planId));
}

/**
 * Turn a preview plan into daily tasks the child can check off.
 * Idempotent: the same plan step is only turned into one task.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, planId: number, userId?: number|null}} options Apply scope.
 * @returns {{plan: object, created: object[], skipped: number}} Apply summary.
 */
export function applyPreviewPlan(database, { childId, planId, userId = null }) {
  const plan = database.prepare(
    'SELECT * FROM preview_plans WHERE id = ? AND child_id = ?'
  ).get(planId, childId);
  if (!plan) {
    throw new AppError(404, '预习计划不存在', 'PREVIEW_PLAN_NOT_FOUND');
  }
  const tasks = JSON.parse(plan.tasks_json ?? '[]');
  if (!tasks.length) {
    throw new AppError(400, '预习计划还没有步骤', 'PREVIEW_PLAN_EMPTY');
  }

  const now = new Date().toISOString();
  const insert = database.prepare(`
    INSERT INTO daily_tasks
      (child_id, task_date, category, subject, title, source, origin, client_uuid, status,
       planned_minutes, stars, note, sort_order, created_by, created_at, updated_at, version)
    VALUES (?, ?, 'family', ?, ?, 'manual', 'preview', ?, 'pending', ?, 0, ?, 250, ?, ?, ?, 1)
  `);

  const created = [];
  let skipped = 0;
  const run = database.transaction(() => {
    tasks.forEach((task, index) => {
      const clientUuid = `preview-${plan.id}-${index}`.slice(0, 64);
      const exists = database.prepare(
        'SELECT 1 AS found FROM daily_tasks WHERE child_id = ? AND client_uuid = ?'
      ).get(childId, clientUuid);
      if (exists) {
        skipped += 1;
        return;
      }
      insert.run(
        childId,
        plan.plan_date,
        plan.subject,
        `预习：${plan.lesson} · ${task.title}`,
        clientUuid,
        task.minutes,
        plan.objectives,
        userId,
        now,
        now
      );
      created.push({ title: `${plan.lesson} · ${task.title}`, minutes: task.minutes });
    });
    database.prepare('UPDATE preview_plans SET status = ?, updated_at = ? WHERE id = ?')
      .run('applied', now, plan.id);
  });
  run();

  writeAudit(database, {
    childId,
    userId,
    action: 'preview_plan.applied',
    entityType: 'preview_plan',
    entityId: plan.id,
    detail: { created: created.length, skipped }
  });

  return {
    plan: toPlanJson(database.prepare('SELECT * FROM preview_plans WHERE id = ?').get(plan.id)),
    created,
    skipped
  };
}

/**
 * Delete a preview plan; already generated daily tasks stay as normal task records.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, planId: number, userId?: number|null}} options Delete scope.
 * @returns {null} Always null.
 */
export function deletePreviewPlan(database, { childId, planId, userId = null }) {
  const result = database.prepare('DELETE FROM preview_plans WHERE id = ? AND child_id = ?')
    .run(planId, childId);
  if (!result.changes) {
    throw new AppError(404, '预习计划不存在', 'PREVIEW_PLAN_NOT_FOUND');
  }
  writeAudit(database, {
    childId,
    userId,
    action: 'preview_plan.deleted',
    entityType: 'preview_plan',
    entityId: planId
  });
  return null;
}
