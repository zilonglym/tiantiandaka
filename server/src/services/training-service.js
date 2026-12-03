import { AppError } from '../errors.js';
import { addDays, localDateString } from '../lib/date.js';
import {
  parseClientUuid,
  parseDate,
  parseOptionalDate,
  parseRequiredText,
  parseText
} from '../lib/validation.js';
import { writeAudit } from './audit-service.js';
import { deleteAttachmentsForOwner } from './attachment-service.js';

/**
 * Convert a training_checkins row into the API representation.
 * @param {object} row Raw database row.
 * @returns {object} Training check-in in camelCase.
 */
export function toTrainingCheckinJson(row) {
  return {
    id: row.id,
    date: row.checkin_date,
    teacherContent: row.teacher_content,
    note: row.note,
    clientUuid: row.client_uuid,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version
  };
}

/**
 * List training check-ins in a date range.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, from: string, to: string}} options Range scope.
 * @returns {object[]} Check-ins ordered by date descending.
 */
export function listTrainingCheckins(database, { childId, from, to }) {
  return database.prepare(`
    SELECT * FROM training_checkins
    WHERE child_id = ? AND checkin_date BETWEEN ? AND ?
    ORDER BY checkin_date DESC
  `).all(childId, from, to).map(toTrainingCheckinJson);
}

/**
 * Create or replace the training check-in for a date (老师当天打卡内容 + 孩子拍照完成).
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, date: string, teacherContent: string, note?: string, clientUuid?: string, version?: number, userId?: number|null}} payload Check-in payload.
 * @returns {object} Saved check-in.
 */
export function saveTrainingCheckin(database, {
  childId,
  date,
  teacherContent,
  note,
  clientUuid,
  version,
  userId = null
}) {
  const cleanDate = parseDate(date, '打卡日期');
  const cleanTeacher = parseText(teacherContent, { field: '老师打卡内容', maxLength: 2000 });
  const cleanNote = parseText(note, { field: '备注', maxLength: 1000 });
  if (!cleanTeacher && !cleanNote) {
    throw new AppError(400, '请填写老师打卡内容或备注', 'TRAINING_CONTENT_REQUIRED');
  }

  const existing = database.prepare(
    'SELECT * FROM training_checkins WHERE child_id = ? AND checkin_date = ?'
  ).get(childId, cleanDate);
  const now = new Date().toISOString();

  if (existing) {
    if (version !== undefined && version !== existing.version) {
      throw new AppError(409, '培训打卡已在其他设备更新，已为你载入最新内容', 'VERSION_CONFLICT', {
        checkin: toTrainingCheckinJson(existing)
      });
    }
    database.prepare(`
      UPDATE training_checkins
      SET teacher_content = ?, note = ?, updated_at = ?, version = version + 1
      WHERE id = ? AND child_id = ?
    `).run(cleanTeacher, cleanNote, now, existing.id, childId);

    writeAudit(database, {
      childId,
      userId,
      action: 'training_checkin.updated',
      entityType: 'training_checkin',
      entityId: existing.id,
      detail: { date: cleanDate }
    });

    return toTrainingCheckinJson(
      database.prepare('SELECT * FROM training_checkins WHERE id = ?').get(existing.id)
    );
  }

  const result = database.prepare(`
    INSERT INTO training_checkins
      (child_id, checkin_date, teacher_content, note, client_uuid, created_by, created_at, updated_at, version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
  `).run(
    childId,
    cleanDate,
    cleanTeacher,
    cleanNote,
    parseClientUuid(clientUuid ?? `train-${childId}-${cleanDate}`),
    userId,
    now,
    now
  );

  writeAudit(database, {
    childId,
    userId,
    action: 'training_checkin.created',
    entityType: 'training_checkin',
    entityId: Number(result.lastInsertRowid),
    detail: { date: cleanDate }
  });

  return toTrainingCheckinJson(
    database.prepare('SELECT * FROM training_checkins WHERE id = ?').get(Number(result.lastInsertRowid))
  );
}

/**
 * Delete a training check-in and its photo attachments.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, checkinId: number, uploadsPath: string, userId?: number|null}} options Delete scope.
 * @returns {Promise<null>} Resolves when deleted.
 */
export async function deleteTrainingCheckin(database, { childId, checkinId, uploadsPath, userId = null }) {
  const existing = database.prepare(
    'SELECT * FROM training_checkins WHERE id = ? AND child_id = ?'
  ).get(checkinId, childId);
  if (!existing) {
    throw new AppError(404, '培训打卡不存在', 'TRAINING_CHECKIN_NOT_FOUND');
  }
  await deleteAttachmentsForOwner(database, {
    childId,
    ownerType: 'training_checkin',
    ownerId: checkinId,
    uploadsPath,
    userId
  });
  database.prepare('DELETE FROM training_checkins WHERE id = ? AND child_id = ?').run(checkinId, childId);
  writeAudit(database, {
    childId,
    userId,
    action: 'training_checkin.deleted',
    entityType: 'training_checkin',
    entityId: checkinId,
    detail: { date: existing.checkin_date }
  });
  return null;
}

/**
 * Weekly or monthly check-in counts for charts.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, granularity?: 'week'|'month', today?: string}} options Stats scope.
 * @returns {{granularity: string, buckets: object[], total: number, from: string, to: string}} Trend buckets.
 */
export function getTrainingStats(database, { childId, granularity = 'week', today }) {
  const endDate = today ? parseDate(today, '统计日期') : localDateString();

  if (granularity === 'month') {
    const from = `${endDate.slice(0, 7)}-01`;
    const startMonth = shiftMonth(from, -5);
    const rows = database.prepare(`
      SELECT substr(checkin_date, 1, 7) AS bucket, COUNT(*) AS count
      FROM training_checkins
      WHERE child_id = ? AND checkin_date BETWEEN ? AND ?
      GROUP BY bucket
    `).all(childId, startMonth, endDate);
    const byBucket = new Map(rows.map((row) => [row.bucket, row.count]));
    const buckets = [];
    for (let index = 0; index < 6; index += 1) {
      const month = shiftMonth(startMonth, index);
      buckets.push({
        label: `${Number(month.slice(5, 7))}月`,
        key: month,
        count: byBucket.get(month.slice(0, 7)) ?? 0
      });
    }
    return {
      granularity: 'month',
      buckets,
      total: buckets.reduce((sum, bucket) => sum + bucket.count, 0),
      from: startMonth,
      to: endDate
    };
  }

  const startDate = addDays(endDate, -27);
  const rows = database.prepare(`
    SELECT checkin_date AS key, COUNT(*) AS count
    FROM training_checkins
    WHERE child_id = ? AND checkin_date BETWEEN ? AND ?
    GROUP BY checkin_date
  `).all(childId, startDate, endDate);
  const byDate = new Map(rows.map((row) => [row.key, row.count]));

  const buckets = [];
  for (let offset = 0; offset < 28; offset += 1) {
    const date = addDays(startDate, offset);
    buckets.push({ label: date.slice(5), key: date, count: byDate.get(date) ?? 0 });
  }
  const weeks = [];
  for (let index = 0; index < 4; index += 1) {
    const slice = buckets.slice(index * 7, index * 7 + 7);
    weeks.push({
      label: `第 ${index + 1} 周`,
      key: slice[0].key,
      count: slice.reduce((sum, bucket) => sum + bucket.count, 0)
    });
  }

  return {
    granularity: 'week',
    buckets: weeks,
    total: weeks.reduce((sum, bucket) => sum + bucket.count, 0),
    from: startDate,
    to: endDate
  };
}

function shiftMonth(monthStart, delta) {
  const date = new Date(`${monthStart}T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + delta);
  return date.toISOString().slice(0, 10);
}

/**
 * Validate the optional training date used by "today" shortcuts.
 * @param {unknown} value Candidate date.
 * @returns {string} Date in YYYY-MM-DD form.
 */
export function resolveTrainingDate(value) {
  return parseOptionalDate(value, '打卡日期') ?? localDateString();
}

/**
 * Ensure the teacher content is present before a photo check-in.
 * @param {unknown} teacherContent Raw teacher content.
 * @returns {string} Validated content.
 */
export function requireTeacherContent(teacherContent) {
  return parseRequiredText(teacherContent, { field: '老师打卡内容', maxLength: 2000 });
}
