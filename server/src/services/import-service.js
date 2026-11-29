import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import { AppError } from '../errors.js';
import { isDateString } from '../lib/date.js';
import { isStoredName, resolveStoredPath } from '../lib/storage.js';
import { writeAudit } from './audit-service.js';
import { EXPORT_FORMAT_VERSION } from './export-service.js';

const CLIENT_UUID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * Merge an exported archive into a child without overwriting existing records.
 * Records are matched by clientUuid, so re-importing the same archive adds nothing.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, userId?: number|null, uploadsPath: string, buffer: Buffer}} options Import payload.
 * @returns {Promise<object>} Import counts.
 */
export async function importArchive(database, { childId, userId = null, uploadsPath, buffer }) {
  if (!buffer?.length) {
    throw new AppError(400, '请选择要导入的 ZIP 文件', 'EMPTY_IMPORT');
  }

  let zip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new AppError(400, '文件不是有效的 ZIP 压缩包', 'INVALID_ARCHIVE');
  }

  const manifest = await readJson(zip, 'manifest.json');
  if (manifest?.formatVersion !== EXPORT_FORMAT_VERSION) {
    throw new AppError(400, '导出文件版本不受支持', 'UNSUPPORTED_FORMAT');
  }

  const tasks = await readJson(zip, 'daily_tasks.json', []);
  const checkins = await readJson(zip, 'checkins.json', []);
  const ledger = await readJson(zip, 'star_ledger.json', []);
  const journals = await readJson(zip, 'journals.json', []);
  const sports = await readJson(zip, 'sports_records.json', []);
  const attachments = await readJson(zip, 'attachments.json', []);

  for (const collection of [tasks, checkins, ledger, journals, sports, attachments]) {
    if (!Array.isArray(collection)) {
      throw new AppError(400, '导出文件结构不正确', 'INVALID_ARCHIVE');
    }
  }

  const now = new Date().toISOString();
  const counts = {
    tasks: 0,
    checkins: 0,
    stars: 0,
    journals: 0,
    sports: 0,
    attachments: 0,
    skipped: 0
  };

  const insertTask = database.prepare(`
    INSERT OR IGNORE INTO daily_tasks
      (child_id, task_date, category, subject, title, source, client_uuid, status,
       planned_minutes, stars, stars_awarded, started_at, finished_at, duration_seconds, note,
       sort_order, created_by, created_at, updated_at, version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const importRows = database.transaction(() => {
    for (const task of tasks) {
      const result = insertTask.run(
        childId,
        requireDate(task.date, '任务日期'),
        requireCategory(task.category),
        requireShortText(task.subject, '学科', 40),
        requireShortText(task.title, '任务名称', 60),
        task.source === 'manual' ? 'manual' : 'template',
        requireUuid(task.clientUuid),
        task.status === 'done' ? 'done' : 'pending',
        optionalNumber(task.plannedMinutes),
        clampNumber(task.stars, 0, 100),
        clampNumber(task.starsAwarded, 0, 100),
        typeof task.startedAt === 'string' ? task.startedAt : null,
        typeof task.finishedAt === 'string' ? task.finishedAt : null,
        optionalNumber(task.durationSeconds),
        typeof task.note === 'string' ? task.note.slice(0, 2000) : '',
        clampNumber(task.sortOrder, 0, 100_000),
        userId,
        now,
        now,
        clampNumber(task.version, 1, 1_000_000, 1)
      );
      counts.tasks += result.changes;
      if (!result.changes) {
        counts.skipped += 1;
      }
    }

    const taskIdByUuid = new Map(
      database.prepare('SELECT id, client_uuid FROM daily_tasks WHERE child_id = ?')
        .all(childId)
        .map((row) => [row.client_uuid, row.id])
    );

    const insertCheckin = database.prepare(`
      INSERT OR IGNORE INTO checkins
        (child_id, daily_task_id, action, stars_delta, duration_seconds, note, client_uuid, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const checkin of checkins) {
      const taskId = taskIdByUuid.get(checkin.taskClientUuid);
      if (!taskId) {
        counts.skipped += 1;
        continue;
      }
      const result = insertCheckin.run(
        childId,
        taskId,
        checkin.action === 'uncheck' ? 'uncheck' : 'check',
        clampNumber(checkin.starsDelta, -100, 100),
        optionalNumber(checkin.durationSeconds),
        typeof checkin.note === 'string' ? checkin.note.slice(0, 2000) : null,
        requireUuid(checkin.clientUuid),
        userId,
        typeof checkin.createdAt === 'string' ? checkin.createdAt : now
      );
      counts.checkins += result.changes;
    }

    const insertLedger = database.prepare(`
      INSERT OR IGNORE INTO star_ledger
        (child_id, delta, reason, source_type, source_id, reversal_of, entry_date, client_uuid, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const ledgerIdByUuid = new Map(
      database.prepare('SELECT id, client_uuid FROM star_ledger WHERE child_id = ?')
        .all(childId)
        .map((row) => [row.client_uuid, row.id])
    );
    for (const entry of ledger) {
      const sourceTaskId = entry.sourceTaskClientUuid
        ? taskIdByUuid.get(entry.sourceTaskClientUuid) ?? null
        : null;
      const reversalOf = entry.reversalOfClientUuid
        ? ledgerIdByUuid.get(entry.reversalOfClientUuid) ?? null
        : null;
      const result = insertLedger.run(
        childId,
        clampNumber(entry.delta, -100, 100),
        requireShortText(entry.reason, '星账本原因', 120),
        requireShortText(entry.sourceType, '来源类型', 40),
        sourceTaskId,
        reversalOf,
        requireDate(entry.entryDate, '星账本日期'),
        requireUuid(entry.clientUuid),
        userId,
        typeof entry.createdAt === 'string' ? entry.createdAt : now
      );
      counts.stars += result.changes;
      if (result.changes) {
        const inserted = database.prepare('SELECT id FROM star_ledger WHERE child_id = ? AND client_uuid = ?')
          .get(childId, entry.clientUuid);
        ledgerIdByUuid.set(entry.clientUuid, inserted.id);
      }
    }

    const insertJournal = database.prepare(`
      INSERT OR IGNORE INTO journals
        (child_id, entry_date, content, client_uuid, created_by, created_at, updated_at, version)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const journal of journals) {
      const result = insertJournal.run(
        childId,
        requireDate(journal.date, '心得日期'),
        typeof journal.content === 'string' ? journal.content.slice(0, 5000) : '',
        requireUuid(journal.clientUuid),
        userId,
        typeof journal.createdAt === 'string' ? journal.createdAt : now,
        typeof journal.updatedAt === 'string' ? journal.updatedAt : now,
        clampNumber(journal.version, 1, 1_000_000, 1)
      );
      counts.journals += result.changes;
      if (!result.changes) {
        counts.skipped += 1;
      }
    }

    const insertSport = database.prepare(`
      INSERT OR IGNORE INTO sports_records
        (child_id, record_date, sport_type, duration_seconds, goals, coach_note, self_note,
         client_uuid, created_by, created_at, updated_at, version)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const record of sports) {
      const result = insertSport.run(
        childId,
        requireDate(record.date, '运动日期'),
        requireShortText(record.sportType ?? 'basketball', '运动类型', 40),
        clampNumber(record.durationSeconds, 0, 86_400),
        clampNumber(record.goals, 0, 10_000),
        typeof record.coachNote === 'string' ? record.coachNote.slice(0, 2000) : '',
        typeof record.selfNote === 'string' ? record.selfNote.slice(0, 2000) : '',
        requireUuid(record.clientUuid),
        userId,
        typeof record.createdAt === 'string' ? record.createdAt : now,
        typeof record.updatedAt === 'string' ? record.updatedAt : now,
        clampNumber(record.version, 1, 1_000_000, 1)
      );
      counts.sports += result.changes;
      if (!result.changes) {
        counts.skipped += 1;
      }
    }

    return { taskIdByUuid };
  });

  const { taskIdByUuid } = importRows();

  const journalIdByUuid = new Map(
    database.prepare('SELECT id, client_uuid FROM journals WHERE child_id = ?')
      .all(childId)
      .map((row) => [row.client_uuid, row.id])
  );
  const sportIdByUuid = new Map(
    database.prepare('SELECT id, client_uuid FROM sports_records WHERE child_id = ?')
      .all(childId)
      .map((row) => [row.client_uuid, row.id])
  );

  for (const attachment of attachments) {
    let ownerId = null;
    if (attachment.ownerType === 'daily_task') {
      ownerId = taskIdByUuid.get(attachment.ownerClientUuid) ?? null;
    } else if (attachment.ownerType === 'journal') {
      ownerId = journalIdByUuid.get(attachment.ownerClientUuid) ?? null;
    } else if (attachment.ownerType === 'sports_record') {
      ownerId = sportIdByUuid.get(attachment.ownerClientUuid) ?? null;
    }

    if (attachment.ownerType !== 'day' && !ownerId) {
      counts.skipped += 1;
      continue;
    }

    const sourceName = String(attachment.storedName ?? '');
    if (!isStoredName(sourceName)) {
      counts.skipped += 1;
      continue;
    }

    const [ownerPrefix, month, fileName] = sourceName.split('/');
    const storedName = Number(ownerPrefix) === childId
      ? sourceName
      : `${childId}/${month}/${fileName}`;

    let fileEntry;
    try {
      fileEntry = zip.file(`attachments/${sourceName}`);
    } catch {
      fileEntry = null;
    }
    if (!fileEntry) {
      counts.skipped += 1;
      continue;
    }

    const targetPath = resolveStoredPath(uploadsPath, storedName);
    const content = await fileEntry.async('nodebuffer');
    await mkdir(path.dirname(targetPath), { recursive: true });
    try {
      await writeFile(targetPath, content, { flag: 'wx' });
    } catch (error) {
      if (error.code !== 'EEXIST') {
        throw error;
      }
    }

    const result = database.prepare(`
      INSERT OR IGNORE INTO attachments
        (child_id, owner_type, owner_id, entry_date, original_name, stored_name, mime_type,
         size_bytes, sha256, client_uuid, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      childId,
      requireOwnerType(attachment.ownerType),
      ownerId,
      typeof attachment.entryDate === 'string' ? attachment.entryDate : null,
      String(attachment.originalName ?? 'attachment').slice(0, 180),
      storedName,
      String(attachment.mimeType ?? 'application/octet-stream').slice(0, 100),
      clampNumber(attachment.sizeBytes, 0, 100 * 1024 * 1024),
      String(attachment.sha256 ?? '').slice(0, 64),
      requireUuid(attachment.clientUuid),
      userId,
      typeof attachment.createdAt === 'string' ? attachment.createdAt : now
    );
    counts.attachments += result.changes;
    if (!result.changes) {
      counts.skipped += 1;
    }
  }

  writeAudit(database, {
    childId,
    userId,
    action: 'data.imported',
    entityType: 'child',
    entityId: childId,
    detail: counts
  });

  return counts;
}

async function readJson(zip, name, fallback = null) {
  const file = zip.file(name);
  if (!file) {
    if (fallback !== null) {
      return fallback;
    }
    throw new AppError(400, '导出文件缺少 manifest.json', 'INVALID_ARCHIVE');
  }
  const text = await file.async('string');
  if (text.length > 20 * 1024 * 1024) {
    throw new AppError(400, '导出文件内容过大', 'INVALID_ARCHIVE');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new AppError(400, `导出文件 ${name} 格式不正确`, 'INVALID_ARCHIVE');
  }
}

function requireUuid(value) {
  if (typeof value !== 'string' || !CLIENT_UUID_PATTERN.test(value)) {
    throw new AppError(400, '导出文件包含不合法的记录标识', 'INVALID_ARCHIVE');
  }
  return value;
}

function requireDate(value, field) {
  if (!isDateString(value)) {
    throw new AppError(400, `导出文件包含不合法的${field}`, 'INVALID_ARCHIVE');
  }
  return value;
}

function requireShortText(value, field, maxLength) {
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength) {
    throw new AppError(400, `导出文件包含不合法的${field}`, 'INVALID_ARCHIVE');
  }
  return value.trim();
}

function requireCategory(value) {
  return ['school', 'family', 'english', 'extra'].includes(value) ? value : 'extra';
}

function requireOwnerType(value) {
  return ['daily_task', 'journal', 'sports_record', 'day'].includes(value) ? value : 'day';
}

function clampNumber(value, min, max, defaultValue = 0) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return defaultValue;
  }
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

function optionalNumber(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : null;
}
