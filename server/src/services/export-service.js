import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { AppError } from '../errors.js';
import { resolveStoredPath } from '../lib/storage.js';

export const EXPORT_FORMAT_VERSION = 1;
export const MAX_EXPORT_ATTACHMENTS = 500;
export const MAX_EXPORT_BYTES = 300 * 1024 * 1024;

/**
 * Build a ZIP archive containing the range's data and attachment files.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, from: string, to: string, uploadsPath: string, appVersion: string}} options Export scope.
 * @returns {Promise<{buffer: Buffer, fileName: string}>} Archive content and suggested file name.
 */
export async function buildExportArchive(database, {
  childId,
  from,
  to,
  uploadsPath,
  appVersion
}) {
  const child = database.prepare('SELECT id, name FROM children WHERE id = ?').get(childId);
  if (!child) {
    throw new AppError(404, '孩子不存在', 'CHILD_NOT_FOUND');
  }

  const tasks = database.prepare(`
    SELECT * FROM daily_tasks
    WHERE child_id = ? AND task_date BETWEEN ? AND ?
    ORDER BY task_date, id
  `).all(childId, from, to);
  const taskUuidById = new Map(tasks.map((task) => [task.id, task.client_uuid]));

  const checkins = database.prepare(`
    SELECT checkins.*, daily_tasks.client_uuid AS task_uuid
    FROM checkins
    INNER JOIN daily_tasks ON daily_tasks.id = checkins.daily_task_id
    WHERE checkins.child_id = ? AND daily_tasks.task_date BETWEEN ? AND ?
    ORDER BY checkins.id
  `).all(childId, from, to);

  const ledger = database.prepare(`
    SELECT * FROM star_ledger
    WHERE child_id = ? AND entry_date BETWEEN ? AND ?
    ORDER BY id
  `).all(childId, from, to);
  const ledgerUuidById = new Map(ledger.map((entry) => [entry.id, entry.client_uuid]));

  const journals = database.prepare(`
    SELECT * FROM journals
    WHERE child_id = ? AND entry_date BETWEEN ? AND ?
    ORDER BY entry_date
  `).all(childId, from, to);

  const sports = database.prepare(`
    SELECT * FROM sports_records
    WHERE child_id = ? AND record_date BETWEEN ? AND ?
    ORDER BY record_date, id
  `).all(childId, from, to);

  const attachmentRows = database.prepare(`
    SELECT attachments.*,
           daily_tasks.task_date AS task_date,
           daily_tasks.client_uuid AS task_uuid,
           journals.entry_date AS journal_date,
           journals.client_uuid AS journal_uuid,
           sports_records.record_date AS sport_date,
           sports_records.client_uuid AS sport_uuid
    FROM attachments
    LEFT JOIN daily_tasks ON attachments.owner_type = 'daily_task' AND daily_tasks.id = attachments.owner_id
    LEFT JOIN journals ON attachments.owner_type = 'journal' AND journals.id = attachments.owner_id
    LEFT JOIN sports_records ON attachments.owner_type = 'sports_record' AND sports_records.id = attachments.owner_id
    WHERE attachments.child_id = ?
  `).all(childId);

  const attachments = attachmentRows.filter((row) => {
    const date = row.entry_date ?? row.task_date ?? row.journal_date ?? row.sport_date;
    return date !== null && date >= from && date <= to;
  });

  if (attachments.length > MAX_EXPORT_ATTACHMENTS) {
    throw new AppError(
      400,
      `本次导出的附件超过 ${MAX_EXPORT_ATTACHMENTS} 个，请缩小日期范围`,
      'EXPORT_TOO_LARGE'
    );
  }
  const totalBytes = attachments.reduce((sum, row) => sum + row.size_bytes, 0);
  if (totalBytes > MAX_EXPORT_BYTES) {
    throw new AppError(400, '本次导出的附件体积过大，请缩小日期范围', 'EXPORT_TOO_LARGE');
  }

  const zip = new JSZip();
  zip.file('manifest.json', JSON.stringify({
    formatVersion: EXPORT_FORMAT_VERSION,
    app: 'tiantian-goal-workbench',
    appVersion,
    exportedAt: new Date().toISOString(),
    child: { id: child.id, name: child.name },
    range: { from, to }
  }, null, 2));

  zip.file('daily_tasks.json', JSON.stringify(tasks.map((task) => ({
    clientUuid: task.client_uuid,
    date: task.task_date,
    category: task.category,
    subject: task.subject,
    title: task.title,
    source: task.source,
    status: task.status,
    plannedMinutes: task.planned_minutes,
    stars: task.stars,
    starsAwarded: task.stars_awarded,
    startedAt: task.started_at,
    finishedAt: task.finished_at,
    durationSeconds: task.duration_seconds,
    note: task.note,
    sortOrder: task.sort_order,
    createdAt: task.created_at,
    updatedAt: task.updated_at,
    version: task.version
  })), null, 2));

  zip.file('checkins.json', JSON.stringify(checkins.map((checkin) => ({
    clientUuid: checkin.client_uuid,
    taskClientUuid: checkin.task_uuid,
    action: checkin.action,
    starsDelta: checkin.stars_delta,
    durationSeconds: checkin.duration_seconds,
    note: checkin.note,
    createdAt: checkin.created_at
  })), null, 2));

  zip.file('star_ledger.json', JSON.stringify(ledger.map((entry) => ({
    clientUuid: entry.client_uuid,
    delta: entry.delta,
    reason: entry.reason,
    sourceType: entry.source_type,
    sourceTaskClientUuid: entry.source_type === 'daily_task' ? taskUuidById.get(entry.source_id) ?? null : null,
    reversalOfClientUuid: entry.reversal_of === null ? null : ledgerUuidById.get(entry.reversal_of) ?? null,
    entryDate: entry.entry_date,
    createdAt: entry.created_at
  })), null, 2));

  zip.file('journals.json', JSON.stringify(journals.map((journal) => ({
    clientUuid: journal.client_uuid,
    date: journal.entry_date,
    content: journal.content,
    createdAt: journal.created_at,
    updatedAt: journal.updated_at,
    version: journal.version
  })), null, 2));

  zip.file('sports_records.json', JSON.stringify(sports.map((record) => ({
    clientUuid: record.client_uuid,
    date: record.record_date,
    sportType: record.sport_type,
    durationSeconds: record.duration_seconds,
    goals: record.goals,
    coachNote: record.coach_note,
    selfNote: record.self_note,
    createdAt: record.created_at,
    updatedAt: record.updated_at,
    version: record.version
  })), null, 2));

  zip.file('attachments.json', JSON.stringify(attachments.map((row) => ({
    clientUuid: row.client_uuid,
    ownerType: row.owner_type,
    ownerClientUuid: row.task_uuid ?? row.journal_uuid ?? row.sport_uuid ?? null,
    entryDate: row.entry_date ?? row.task_date ?? row.journal_date ?? row.sport_date ?? null,
    originalName: row.original_name,
    storedName: row.stored_name,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    createdAt: row.created_at
  })), null, 2));

  for (const row of attachments) {
    try {
      const content = await readFile(resolveStoredPath(uploadsPath, row.stored_name));
      zip.file(`attachments/${row.stored_name}`, content);
    } catch (error) {
      if (error.code !== 'ENOENT') {
        throw error;
      }
      console.warn(JSON.stringify({
        event: 'export_attachment_missing',
        attachmentId: row.id,
        storedName: row.stored_name
      }));
    }
  }

  const buffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 }
  });

  return { buffer, fileName: `tiantian-${child.name}-${from}-${to}.zip` };
}
