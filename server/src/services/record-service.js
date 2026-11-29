import { AppError, conflictError } from '../errors.js';
import {
  parseClientUuid,
  parseInteger,
  parseText
} from '../lib/validation.js';
import { writeAudit } from './audit-service.js';
import { deleteAttachmentsForOwner } from './attachment-service.js';

/**
 * Convert a journals row into the API representation.
 * @param {object} row Raw database row.
 * @returns {object} Journal in camelCase.
 */
export function toJournalJson(row) {
  return {
    id: row.id,
    date: row.entry_date,
    content: row.content,
    clientUuid: row.client_uuid,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version
  };
}

/**
 * List growth journals in a date range.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, from: string, to: string}} options Range scope.
 * @returns {object[]} Journals ordered by date.
 */
export function listJournals(database, { childId, from, to }) {
  return database.prepare(`
    SELECT * FROM journals
    WHERE child_id = ? AND entry_date BETWEEN ? AND ?
    ORDER BY entry_date DESC
  `).all(childId, from, to).map(toJournalJson);
}

/**
 * Create or update the single growth journal entry for a date.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, date: string, content: string, clientUuid: string, version?: number, userId?: number|null}} payload Journal payload.
 * @returns {object} Saved journal.
 */
export function saveJournal(database, { childId, date, content, clientUuid, version, userId = null }) {
  const cleanContent = parseText(content, { field: '成长心得', maxLength: 5000 });
  const existing = database.prepare(
    'SELECT * FROM journals WHERE child_id = ? AND entry_date = ?'
  ).get(childId, date);

  const now = new Date().toISOString();

  if (existing) {
    if (version !== undefined && version !== existing.version) {
      throw conflictError('成长心得已在其他设备更新，已为你载入最新内容', {
        journal: toJournalJson(existing)
      });
    }
    database.prepare(`
      UPDATE journals SET content = ?, updated_at = ?, version = version + 1
      WHERE id = ? AND child_id = ?
    `).run(cleanContent, now, existing.id, childId);

    writeAudit(database, {
      childId,
      userId,
      action: 'journal.updated',
      entityType: 'journal',
      entityId: existing.id,
      detail: { date }
    });

    return toJournalJson(database.prepare('SELECT * FROM journals WHERE id = ?').get(existing.id));
  }

  const result = database.prepare(`
    INSERT INTO journals (child_id, entry_date, content, client_uuid, created_by, created_at, updated_at, version)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1)
  `).run(
    childId,
    date,
    cleanContent,
    parseClientUuid(clientUuid),
    userId,
    now,
    now
  );

  writeAudit(database, {
    childId,
    userId,
    action: 'journal.created',
    entityType: 'journal',
    entityId: Number(result.lastInsertRowid),
    detail: { date }
  });

  return toJournalJson(
    database.prepare('SELECT * FROM journals WHERE id = ?').get(Number(result.lastInsertRowid))
  );
}

/**
 * Convert a sports_records row into the API representation.
 * @param {object} row Raw database row.
 * @returns {object} Sports record in camelCase.
 */
export function toSportJson(row) {
  return {
    id: row.id,
    date: row.record_date,
    sportType: row.sport_type,
    durationSeconds: row.duration_seconds,
    goals: row.goals,
    coachNote: row.coach_note,
    selfNote: row.self_note,
    clientUuid: row.client_uuid,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version
  };
}

/**
 * List sports records in a date range.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, from: string, to: string}} options Range scope.
 * @returns {object[]} Records ordered by date descending.
 */
export function listSports(database, { childId, from, to }) {
  return database.prepare(`
    SELECT * FROM sports_records
    WHERE child_id = ? AND record_date BETWEEN ? AND ?
    ORDER BY record_date DESC, id DESC
  `).all(childId, from, to).map(toSportJson);
}

/**
 * Create a basketball training record. Idempotent by clientUuid.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, date: string, durationSeconds: number, goals: number, coachNote?: string, selfNote?: string, clientUuid: string, userId?: number|null}} payload Record payload.
 * @returns {{record: object, created: boolean}} Created record.
 */
export function createSport(database, {
  childId,
  date,
  durationSeconds,
  goals,
  coachNote = '',
  selfNote = '',
  clientUuid,
  userId = null
}) {
  const uuid = parseClientUuid(clientUuid);
  const existing = database.prepare('SELECT * FROM sports_records WHERE child_id = ? AND client_uuid = ?').get(childId, uuid);
  if (existing) {
    if (existing.child_id !== childId) {
      throw new AppError(409, '该记录标识已被其他孩子使用', 'CLIENT_UUID_CONFLICT');
    }
    return { record: toSportJson(existing), created: false };
  }

  const now = new Date().toISOString();
  const result = database.prepare(`
    INSERT INTO sports_records
      (child_id, record_date, sport_type, duration_seconds, goals, coach_note, self_note,
       client_uuid, created_by, created_at, updated_at, version)
    VALUES (?, ?, 'basketball', ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `).run(
    childId,
    date,
    parseInteger(durationSeconds, { field: '运动时长', min: 0, max: 86_400 }),
    parseInteger(goals, { field: '进球数', min: 0, max: 10_000 }),
    parseText(coachNote, { field: '教练点评', maxLength: 2000 }),
    parseText(selfNote, { field: '自我总结', maxLength: 2000 }),
    uuid,
    userId,
    now,
    now
  );

  const row = database.prepare('SELECT * FROM sports_records WHERE id = ?')
    .get(Number(result.lastInsertRowid));
  writeAudit(database, {
    childId,
    userId,
    action: 'sports.created',
    entityType: 'sports_record',
    entityId: row.id,
    detail: { date, durationSeconds: row.duration_seconds, goals: row.goals }
  });

  return { record: toSportJson(row), created: true };
}

/**
 * Update a sports record with optimistic concurrency.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, recordId: number, patch: object, userId?: number|null}} payload Update payload.
 * @returns {object} Updated record.
 */
export function updateSport(database, { childId, recordId, patch, userId = null }) {
  const row = database.prepare('SELECT * FROM sports_records WHERE id = ? AND child_id = ?')
    .get(recordId, childId);
  if (!row) {
    throw new AppError(404, '运动记录不存在', 'SPORT_NOT_FOUND');
  }
  if (patch.version !== undefined && patch.version !== row.version) {
    throw conflictError('运动记录已在其他设备更新，已为你载入最新内容', {
      record: toSportJson(row)
    });
  }

  const next = {
    durationSeconds: 'durationSeconds' in patch
      ? parseInteger(patch.durationSeconds, { field: '运动时长', min: 0, max: 86_400 })
      : row.duration_seconds,
    goals: 'goals' in patch
      ? parseInteger(patch.goals, { field: '进球数', min: 0, max: 10_000 })
      : row.goals,
    coachNote: 'coachNote' in patch
      ? parseText(patch.coachNote, { field: '教练点评', maxLength: 2000 })
      : row.coach_note,
    selfNote: 'selfNote' in patch
      ? parseText(patch.selfNote, { field: '自我总结', maxLength: 2000 })
      : row.self_note
  };

  database.prepare(`
    UPDATE sports_records
    SET duration_seconds = ?, goals = ?, coach_note = ?, self_note = ?,
        updated_at = ?, version = version + 1
    WHERE id = ? AND child_id = ?
  `).run(
    next.durationSeconds,
    next.goals,
    next.coachNote,
    next.selfNote,
    new Date().toISOString(),
    recordId,
    childId
  );

  writeAudit(database, {
    childId,
    userId,
    action: 'sports.updated',
    entityType: 'sports_record',
    entityId: recordId,
    detail: { fields: Object.keys(patch).filter((key) => key !== 'version') }
  });

  return toSportJson(
    database.prepare('SELECT * FROM sports_records WHERE id = ?').get(recordId)
  );
}

/**
 * Delete a sports record together with its attachments.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, recordId: number, uploadsPath: string, userId?: number|null}} options Delete scope.
 * @returns {Promise<void>} Resolves after deletion.
 */
export async function deleteSport(database, { childId, recordId, uploadsPath, userId = null }) {
  const row = database.prepare('SELECT * FROM sports_records WHERE id = ? AND child_id = ?')
    .get(recordId, childId);
  if (!row) {
    throw new AppError(404, '运动记录不存在', 'SPORT_NOT_FOUND');
  }

  await deleteAttachmentsForOwner(database, {
    childId,
    ownerType: 'sports_record',
    ownerId: recordId,
    uploadsPath,
    userId
  });
  database.prepare('DELETE FROM sports_records WHERE id = ? AND child_id = ?').run(recordId, childId);
  writeAudit(database, {
    childId,
    userId,
    action: 'sports.deleted',
    entityType: 'sports_record',
    entityId: recordId,
    detail: { date: row.record_date }
  });
}
