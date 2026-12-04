import { AppError, conflictError } from '../errors.js';
import { localDateString } from '../lib/date.js';
import {
  parseClientUuid,
  parseDate,
  parseInteger,
  parseOptionalTimestamp,
  parseRequiredText,
  parseText
} from '../lib/validation.js';
import { writeAudit } from './audit-service.js';
import { appendLedgerEntry, getStarBalance } from './star-service.js';
import { ensureDefaultTemplates, listTemplates } from './task-template-service.js';

const CATEGORY_ORDER_SQL = `CASE category
  WHEN 'school' THEN 0
  WHEN 'family' THEN 1
  WHEN 'english' THEN 2
  ELSE 3
END`;

const CATEGORY_LABELS = {
  school: '学校作业',
  family: '家庭作业',
  english: '英语清单',
  extra: '附加项'
};

/**
 * Convert a daily_tasks row into the API representation.
 * @param {object} row Raw database row.
 * @returns {object} Task in camelCase.
 */
export function toTaskJson(row) {
  return {
    id: row.id,
    date: row.task_date,
    category: row.category,
    categoryLabel: CATEGORY_LABELS[row.category] ?? row.category,
    subject: row.subject,
    title: row.title,
    source: row.source,
    origin: row.origin ?? 'self',
    clientUuid: row.client_uuid,
    status: row.status,
    plannedMinutes: row.planned_minutes,
    stars: row.stars,
    starsAwarded: row.stars_awarded,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    durationSeconds: row.duration_seconds,
    note: row.note,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version
  };
}

/**
 * List tasks for one day in display order.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, date: string}} options Query scope.
 * @returns {object[]} Tasks in camelCase.
 */
export function listTasks(database, { childId, date }) {
  return database.prepare(`
    SELECT * FROM daily_tasks
    WHERE child_id = ? AND task_date = ?
    ORDER BY ${CATEGORY_ORDER_SQL}, sort_order, id
  `).all(childId, date).map(toTaskJson);
}

/**
 * Generate the day's tasks from active templates. Idempotent per child and date.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, date: string, userId?: number|null}} options Generation scope.
 * @returns {number} Number of tasks created.
 */
export function ensureDailyTasks(database, { childId, date, userId = null }) {
  const targetDate = parseDate(date);
  ensureDefaultTemplates(database, { childId, userId });

  const weekday = weekdayBit(targetDate);
  const templates = listTemplates(database, childId);
  const insert = database.prepare(`
    INSERT OR IGNORE INTO daily_tasks
      (child_id, task_date, category, subject, title, source, client_uuid, status,
       planned_minutes, stars, stars_awarded, note, sort_order, created_by, created_at, updated_at, version)
    VALUES (?, ?, ?, ?, ?, 'template', ?, 'pending', NULL, ?, 0, '', ?, ?, ?, ?, 1)
  `);
  const now = new Date().toISOString();

  const generate = database.transaction(() => {
    let created = 0;
    for (const template of templates) {
      if ((template.weekday_mask & weekday) === 0) {
        continue;
      }
      const result = insert.run(
        childId,
        targetDate,
        template.category,
        template.subject,
        template.title,
        `tpl-${template.id}-${targetDate}`,
        template.default_stars,
        template.sort_order,
        userId,
        now,
        now
      );
      created += result.changes;
    }
    return created;
  });

  return generate();
}

/**
 * Build the today workspace payload, generating missing tasks first.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, date: string, userId?: number|null}} options Workspace scope.
 * @returns {object} Workspace payload.
 */
export function getWorkspace(database, { childId, date, userId = null }) {
  const targetDate = parseDate(date);
  ensureDailyTasks(database, { childId, date: targetDate, userId });

  const tasks = listTasks(database, { childId, date: targetDate });
  const child = database.prepare('SELECT id, name FROM children WHERE id = ?').get(childId);

  return {
    date: targetDate,
    serverTime: new Date().toISOString(),
    child,
    tasks,
    starBalance: getStarBalance(database, childId),
    summary: summarize(tasks)
  };
}

function summarize(tasks) {
  const summary = {
    total: tasks.length,
    done: 0,
    totalDurationSeconds: 0,
    starEarnedToday: 0,
    categories: {}
  };

  for (const task of tasks) {
    const bucket = summary.categories[task.category] ?? {
      label: task.categoryLabel,
      total: 0,
      done: 0
    };
    bucket.total += 1;
    if (task.status === 'done') {
      bucket.done += 1;
      summary.done += 1;
      summary.totalDurationSeconds += task.durationSeconds ?? 0;
      summary.starEarnedToday += task.starsAwarded;
    }
    summary.categories[task.category] = bucket;
  }

  return summary;
}

/**
 * Create a manual extra task for a day. Idempotent by clientUuid.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, date: string, title: string, stars: number, plannedMinutes?: number|null, clientUuid: string, userId?: number|null}} payload Task payload.
 * @returns {{task: object, created: boolean}} Created task and whether it was new.
 */
export function createManualTask(database, {
  childId,
  date,
  title,
  stars,
  plannedMinutes = null,
  clientUuid,
  userId = null
}) {
  const targetDate = parseDate(date);
  const uuid = parseClientUuid(clientUuid);
  const existing = database.prepare('SELECT * FROM daily_tasks WHERE child_id = ? AND client_uuid = ?').get(childId, uuid);
  if (existing) {
    if (existing.child_id !== childId) {
      throw new AppError(409, '该记录标识已被其他孩子使用', 'CLIENT_UUID_CONFLICT');
    }
    return { task: toTaskJson(existing), created: false };
  }

  const now = new Date().toISOString();
  const sortOrder = database.prepare(`
    SELECT COALESCE(MAX(sort_order), 300) + 10 AS next FROM daily_tasks
    WHERE child_id = ? AND task_date = ?
  `).get(childId, targetDate).next;

  const result = database.prepare(`
    INSERT INTO daily_tasks
      (child_id, task_date, category, subject, title, source, client_uuid, status,
       planned_minutes, stars, stars_awarded, note, sort_order, created_by, created_at, updated_at, version)
    VALUES (?, ?, 'extra', 'custom', ?, 'manual', ?, 'pending', ?, ?, 0, '', ?, ?, ?, ?, 1)
  `).run(
    childId,
    targetDate,
    parseRequiredText(title, { field: '附加项名称', maxLength: 60 }),
    uuid,
    plannedMinutes,
    parseInteger(stars, { field: '星数', min: 0, max: 100 }),
    sortOrder,
    userId,
    now,
    now
  );

  const row = database.prepare('SELECT * FROM daily_tasks WHERE id = ?')
    .get(Number(result.lastInsertRowid));
  writeAudit(database, {
    childId,
    userId,
    action: 'task.created',
    entityType: 'daily_task',
    entityId: row.id,
    detail: { title: row.title, stars: row.stars, date: targetDate }
  });

  return { task: toTaskJson(row), created: true };
}

/**
 * Update editable task fields with optimistic concurrency.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, taskId: number, patch: object, userId?: number|null}} payload Update payload.
 * @returns {object} Updated task.
 */
export function updateTask(database, { childId, taskId, patch, userId = null }) {
  const row = getTaskRow(database, { childId, taskId });
  if (!row) {
    throw new AppError(404, '任务不存在', 'TASK_NOT_FOUND');
  }
  if (patch.version !== undefined && patch.version !== row.version) {
    throw conflictError('任务已在其他设备更新，已为你载入最新内容', { task: toTaskJson(row) });
  }

  const next = {
    note: row.note,
    startedAt: row.started_at,
    plannedMinutes: row.planned_minutes,
    title: row.title,
    stars: row.stars
  };

  if ('note' in patch) {
    next.note = parseText(patch.note, { field: '备注', maxLength: 2000 });
  }
  if ('startedAt' in patch) {
    next.startedAt = parseOptionalTimestamp(patch.startedAt, '开始时间');
  }
  if ('plannedMinutes' in patch) {
    next.plannedMinutes = patch.plannedMinutes === null
      ? null
      : parseInteger(patch.plannedMinutes, { field: '计划分钟', min: 0, max: 600 });
  }
  if ('title' in patch) {
    requireManual(row, '仅附加项可以修改名称');
    next.title = parseRequiredText(patch.title, { field: '附加项名称', maxLength: 60 });
  }
  if ('stars' in patch) {
    requireManual(row, '仅附加项可以修改星数');
    if (row.status === 'done') {
      throw new AppError(400, '已完成的附加项不能修改星数，请先撤销打卡', 'TASK_ALREADY_DONE');
    }
    next.stars = parseInteger(patch.stars, { field: '星数', min: 0, max: 100 });
  }

  database.prepare(`
    UPDATE daily_tasks
    SET note = ?, started_at = ?, planned_minutes = ?, title = ?, stars = ?,
        updated_at = ?, version = version + 1
    WHERE id = ? AND child_id = ?
  `).run(
    next.note,
    next.startedAt,
    next.plannedMinutes,
    next.title,
    next.stars,
    new Date().toISOString(),
    taskId,
    childId
  );

  writeAudit(database, {
    childId,
    userId,
    action: 'task.updated',
    entityType: 'daily_task',
    entityId: taskId,
    detail: { fields: Object.keys(patch).filter((key) => key !== 'version') }
  });

  return toTaskJson(getTaskRow(database, { childId, taskId }));
}

/**
 * Backfill the recorded duration of a completed school or family task.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, taskId: number, durationSeconds: number, userId: number, isAdmin: boolean}} options Update payload.
 * @returns {object} Updated task.
 */
export function backfillTaskDuration(database, {
  childId,
  taskId,
  durationSeconds,
  userId,
  isAdmin
}) {
  if (!isAdmin) {
    throw new AppError(403, '仅管理员可以补记作业用时', 'ADMIN_REQUIRED');
  }
  const row = getTaskRow(database, { childId, taskId });
  if (!row) {
    throw new AppError(404, '任务不存在', 'TASK_NOT_FOUND');
  }
  if (!['school', 'family'].includes(row.category)) {
    throw new AppError(400, '仅支持补记学校作业和家庭作业用时', 'TASK_DURATION_NOT_EDITABLE');
  }
  if (row.status !== 'done') {
    throw new AppError(400, '请先完成任务，再补记实际用时', 'TASK_NOT_COMPLETED');
  }
  const duration = parseInteger(durationSeconds, {
    field: '用时秒数',
    min: 0,
    max: 86_400
  });
  const now = new Date().toISOString();
  database.prepare(`
    UPDATE daily_tasks
    SET duration_seconds = ?, updated_at = ?, version = version + 1
    WHERE id = ? AND child_id = ?
  `).run(duration, now, taskId, childId);

  writeAudit(database, {
    childId,
    userId,
    action: 'task.duration_backfilled',
    entityType: 'daily_task',
    entityId: taskId,
    detail: {
      previousDurationSeconds: row.duration_seconds,
      durationSeconds: duration,
      date: row.task_date,
      category: row.category
    }
  });
  return toTaskJson(getTaskRow(database, { childId, taskId }));
}

/**
 * Mark a task done and award its stars through the ledger.
 * Idempotent: repeating a check with the same clientUuid or on a done task is a no-op.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, taskId: number, clientUuid: string, note?: string, durationSeconds?: number|null, finishedAt?: string|null, userId?: number|null}} payload Check payload.
 * @returns {{task: object, duplicate: boolean}} Updated task.
 */
export function checkTask(database, {
  childId,
  taskId,
  clientUuid,
  note,
  durationSeconds = null,
  finishedAt = null,
  userId = null
}) {
  const row = getTaskRow(database, { childId, taskId });
  if (!row) {
    throw new AppError(404, '任务不存在', 'TASK_NOT_FOUND');
  }
  const uuid = parseClientUuid(clientUuid);
  const existingCheckin = database.prepare('SELECT id FROM checkins WHERE child_id = ? AND client_uuid = ?').get(childId, uuid);
  if (existingCheckin || row.status === 'done') {
    return { task: toTaskJson(row), duplicate: true };
  }

  const now = new Date().toISOString();
  const finished = parseOptionalTimestamp(finishedAt, '完成时间') ?? now;
  const duration = durationSeconds === null || durationSeconds === undefined
    ? computeDuration(row.started_at, finished)
    : parseInteger(durationSeconds, { field: '用时秒数', min: 0, max: 86_400 });
  const cleanNote = note === undefined ? null : parseText(note, { field: '备注', maxLength: 2000 });

  const applyCheck = database.transaction(() => {
    database.prepare(`
      UPDATE daily_tasks
      SET status = 'done', finished_at = ?, duration_seconds = ?,
          note = COALESCE(?, note), stars_awarded = stars, updated_at = ?, version = version + 1
      WHERE id = ? AND child_id = ?
    `).run(finished, duration, cleanNote, now, taskId, childId);

    database.prepare(`
      INSERT INTO checkins
        (child_id, daily_task_id, action, stars_delta, duration_seconds, note, client_uuid, created_by, created_at)
      VALUES (?, ?, 'check', ?, ?, ?, ?, ?, ?)
    `).run(childId, taskId, row.stars, duration, cleanNote, uuid, userId, now);

    let ledgerId = null;
    if (row.stars > 0) {
      const entry = appendLedgerEntry(database, {
        childId,
        delta: row.stars,
        reason: `${row.title} 完成`,
        sourceType: 'daily_task',
        sourceId: taskId,
        entryDate: row.task_date,
        clientUuid: `star-${uuid}`,
        userId
      });
      ledgerId = entry.id;
      database.prepare('UPDATE daily_tasks SET stars_ledger_id = ? WHERE id = ?')
        .run(ledgerId, taskId);
    }

    writeAudit(database, {
      childId,
      userId,
      action: 'task.checked',
      entityType: 'daily_task',
      entityId: taskId,
      detail: { stars: row.stars, durationSeconds: duration, date: row.task_date }
    });
  });

  applyCheck();
  return { task: toTaskJson(getTaskRow(database, { childId, taskId })), duplicate: false };
}

/**
 * Undo a completed task, reversing any awarded stars with a new ledger entry.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, taskId: number, clientUuid: string, userId?: number|null}} payload Uncheck payload.
 * @returns {{task: object, duplicate: boolean}} Updated task.
 */
export function uncheckTask(database, { childId, taskId, clientUuid, userId = null }) {
  const row = getTaskRow(database, { childId, taskId });
  if (!row) {
    throw new AppError(404, '任务不存在', 'TASK_NOT_FOUND');
  }
  const uuid = parseClientUuid(clientUuid);
  const existingCheckin = database.prepare('SELECT id FROM checkins WHERE child_id = ? AND client_uuid = ?').get(childId, uuid);
  if (existingCheckin || row.status === 'pending') {
    return { task: toTaskJson(row), duplicate: true };
  }

  const now = new Date().toISOString();
  const reverse = database.transaction(() => {
    database.prepare(`
      UPDATE daily_tasks
      SET status = 'pending', started_at = NULL, finished_at = NULL, duration_seconds = NULL,
          stars_awarded = 0, stars_ledger_id = NULL, updated_at = ?, version = version + 1
      WHERE id = ? AND child_id = ?
    `).run(now, taskId, childId);

    database.prepare(`
      INSERT INTO checkins
        (child_id, daily_task_id, action, stars_delta, duration_seconds, note, client_uuid, created_by, created_at)
      VALUES (?, ?, 'uncheck', ?, NULL, NULL, ?, ?, ?)
    `).run(childId, taskId, -row.stars_awarded, uuid, userId, now);

    if (row.stars_awarded > 0) {
      appendLedgerEntry(database, {
        childId,
        delta: -row.stars_awarded,
        reason: `撤销 ${row.title}`,
        sourceType: 'daily_task',
        sourceId: taskId,
        reversalOf: row.stars_ledger_id,
        entryDate: localDateString(),
        clientUuid: `star-un-${uuid}`,
        userId
      });
    }

    writeAudit(database, {
      childId,
      userId,
      action: 'task.unchecked',
      entityType: 'daily_task',
      entityId: taskId,
      detail: { reversedStars: row.stars_awarded, date: row.task_date }
    });
  });

  reverse();
  return { task: toTaskJson(getTaskRow(database, { childId, taskId })), duplicate: false };
}

/**
 * Load a task row scoped to a child.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, taskId: number}} scope Lookup scope.
 * @returns {object|undefined} Raw row.
 */
export function getTaskRow(database, { childId, taskId }) {
  const normalizedId = parseInteger(taskId, { field: '任务 ID', min: 1 });
  return database.prepare('SELECT * FROM daily_tasks WHERE id = ? AND child_id = ?')
    .get(normalizedId, childId);
}

function weekdayBit(date) {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return 1 << ((day + 6) % 7);
}

function computeDuration(startedAt, finishedAt) {
  if (!startedAt) {
    return null;
  }
  const start = new Date(startedAt).getTime();
  const end = new Date(finishedAt).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) {
    return null;
  }
  return Math.round((end - start) / 1000);
}

function requireManual(row, message) {
  if (row.source !== 'manual') {
    throw new AppError(400, message, 'TASK_NOT_EDITABLE');
  }
}
