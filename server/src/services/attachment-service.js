import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { AppError } from '../errors.js';
import { localDateString } from '../lib/date.js';
import { normalizeOriginalName, resolveStoredPath } from '../lib/storage.js';
import { parseOptionalDate } from '../lib/validation.js';
import { writeAudit } from './audit-service.js';

export const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;

/** Allowed upload MIME types mapped to the stored extension. */
export const ALLOWED_MIME_TYPES = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
  ['image/heic', 'heic'],
  ['application/pdf', 'pdf'],
  ['text/plain', 'txt']
]);

const OWNER_TABLES = {
  daily_task: 'daily_tasks',
  journal: 'journals',
  sports_record: 'sports_records',
  wrong_question: 'wrong_questions',
  training_checkin: 'training_checkins'
};

/**
 * Convert an attachments row into the API representation.
 * @param {object} row Raw database row.
 * @returns {object} Attachment in camelCase.
 */
export function toAttachmentJson(row) {
  return {
    id: row.id,
    ownerType: row.owner_type,
    ownerId: row.owner_id,
    date: row.entry_date,
    originalName: row.original_name,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    clientUuid: row.client_uuid,
    createdAt: row.created_at
  };
}

/**
 * Persist an uploaded file and its metadata. Idempotent by clientUuid.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, userId?: number|null, uploadsPath: string, ownerType: string, ownerId?: number|null, entryDate?: string|null, clientUuid: string, file: {originalname: string, mimetype: string, size: number, buffer: Buffer}}} options Upload payload.
 * @returns {Promise<object>} Stored attachment.
 */
export async function saveAttachment(database, {
  childId,
  userId = null,
  uploadsPath,
  ownerType,
  ownerId = null,
  entryDate = null,
  clientUuid,
  file
}) {
  const existing = database.prepare('SELECT * FROM attachments WHERE child_id = ? AND client_uuid = ?').get(childId, clientUuid);
  if (existing) {
    if (existing.child_id !== childId) {
      throw new AppError(409, '该附件标识已被其他孩子使用', 'CLIENT_UUID_CONFLICT');
    }
    return toAttachmentJson(existing);
  }

  const extension = ALLOWED_MIME_TYPES.get(file?.mimetype);
  if (!extension) {
    throw new AppError(400, '仅支持 JPG、PNG、WebP、GIF、HEIC、PDF 或 TXT 文件', 'UNSUPPORTED_FILE_TYPE');
  }
  if (!file.size) {
    throw new AppError(400, '文件内容为空', 'EMPTY_FILE');
  }

  const resolvedOwner = resolveOwner(database, { childId, ownerType, ownerId, entryDate });
  const month = localDateString().slice(0, 7);
  const storedName = `${childId}/${month}/${randomUUID()}.${extension}`;
  const absolutePath = resolveStoredPath(uploadsPath, storedName);
  const sha256 = createHash('sha256').update(file.buffer).digest('hex');

  await mkdir(path.dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, file.buffer, { flag: 'wx' });

  const now = new Date().toISOString();
  const result = database.prepare(`
    INSERT INTO attachments
      (child_id, owner_type, owner_id, entry_date, original_name, stored_name, mime_type,
       size_bytes, sha256, client_uuid, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    childId,
    ownerType,
    resolvedOwner.ownerId,
    resolvedOwner.entryDate,
    normalizeOriginalName(file.originalname),
    storedName,
    file.mimetype,
    file.size,
    sha256,
    clientUuid,
    userId,
    now
  );

  writeAudit(database, {
    childId,
    userId,
    action: 'attachment.uploaded',
    entityType: 'attachment',
    entityId: Number(result.lastInsertRowid),
    detail: { ownerType, ownerId: resolvedOwner.ownerId, sizeBytes: file.size }
  });

  const row = database.prepare('SELECT * FROM attachments WHERE id = ?')
    .get(Number(result.lastInsertRowid));
  return toAttachmentJson(row);
}

/**
 * List attachments for one owner or one day.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, ownerType?: string, ownerId?: number|null, date?: string|null}} options Filter scope.
 * @returns {object[]} Attachments newest first.
 */
export function listAttachments(database, { childId, ownerType, ownerId, date }) {
  if (date) {
    return database.prepare(`
      SELECT * FROM attachments WHERE child_id = ? AND entry_date = ? ORDER BY id DESC
    `).all(childId, parseOptionalDate(date, '日期')).map(toAttachmentJson);
  }

  if (ownerType) {
    if (ownerId === undefined || ownerId === null) {
      return database.prepare(`
        SELECT * FROM attachments WHERE child_id = ? AND owner_type = ? ORDER BY id DESC
      `).all(childId, ownerType).map(toAttachmentJson);
    }
    return database.prepare(`
      SELECT * FROM attachments WHERE child_id = ? AND owner_type = ? AND owner_id = ? ORDER BY id DESC
    `).all(childId, ownerType, ownerId).map(toAttachmentJson);
  }

  return database.prepare('SELECT * FROM attachments WHERE child_id = ? ORDER BY id DESC LIMIT 200')
    .all(childId).map(toAttachmentJson);
}

/**
 * Load an attachment row scoped to a child.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, attachmentId: number}} scope Lookup scope.
 * @returns {object|undefined} Raw row.
 */
export function getAttachmentRow(database, { childId, attachmentId }) {
  return database.prepare('SELECT * FROM attachments WHERE id = ? AND child_id = ?')
    .get(attachmentId, childId);
}

/**
 * Read an attachment file from disk.
 * @param {string} uploadsPath Uploads root.
 * @param {object} row Raw attachment row.
 * @returns {Promise<Buffer>} File content.
 */
export async function readAttachmentFile(uploadsPath, row) {
  return readFile(resolveStoredPath(uploadsPath, row.stored_name));
}

/**
 * Delete an attachment row and its file.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, attachmentId: number, userId?: number|null, uploadsPath: string}} options Delete scope.
 * @returns {Promise<void>} Resolves after deletion.
 */
export async function deleteAttachment(database, { childId, attachmentId, userId = null, uploadsPath }) {
  const row = getAttachmentRow(database, { childId, attachmentId });
  if (!row) {
    throw new AppError(404, '附件不存在', 'ATTACHMENT_NOT_FOUND');
  }

  database.prepare('DELETE FROM attachments WHERE id = ? AND child_id = ?').run(attachmentId, childId);
  await rm(resolveStoredPath(uploadsPath, row.stored_name), { force: true });
  writeAudit(database, {
    childId,
    userId,
    action: 'attachment.deleted',
    entityType: 'attachment',
    entityId: attachmentId,
    detail: { ownerType: row.owner_type, ownerId: row.owner_id }
  });
}

/**
 * Remove every attachment that belongs to a record.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, ownerType: string, ownerId: number, uploadsPath: string, userId?: number|null}} options Owner scope.
 * @returns {Promise<number>} Number of attachments removed.
 */
export async function deleteAttachmentsForOwner(database, { childId, ownerType, ownerId, uploadsPath, userId = null }) {
  const rows = database.prepare(`
    SELECT * FROM attachments WHERE child_id = ? AND owner_type = ? AND owner_id = ?
  `).all(childId, ownerType, ownerId);

  for (const row of rows) {
    await rm(resolveStoredPath(uploadsPath, row.stored_name), { force: true });
  }
  database.prepare(`
    DELETE FROM attachments WHERE child_id = ? AND owner_type = ? AND owner_id = ?
  `).run(childId, ownerType, ownerId);

  if (rows.length > 0) {
    writeAudit(database, {
      childId,
      userId,
      action: 'attachment.bulk_deleted',
      entityType: ownerType,
      entityId: ownerId,
      detail: { count: rows.length }
    });
  }
  return rows.length;
}

function resolveOwner(database, { childId, ownerType, ownerId, entryDate }) {
  if (ownerType === 'day') {
    if (ownerId !== null && ownerId !== undefined) {
      throw new AppError(400, '按天上传的附件不能指定归属记录', 'INVALID_ATTACHMENT_OWNER');
    }
    const date = parseOptionalDate(entryDate, '附件日期');
    if (!date) {
      throw new AppError(400, '按天上传的附件需要日期', 'INVALID_ATTACHMENT_OWNER');
    }
    return { ownerId: null, entryDate: date };
  }

  const table = OWNER_TABLES[ownerType];
  if (!table) {
    throw new AppError(400, '附件归属类型不支持', 'INVALID_ATTACHMENT_OWNER');
  }
  const normalizedId = Number(ownerId);
  if (!Number.isInteger(normalizedId) || normalizedId <= 0) {
    throw new AppError(400, '附件归属记录不合法', 'INVALID_ATTACHMENT_OWNER');
  }
  const exists = database.prepare(`SELECT 1 AS found FROM ${table} WHERE id = ? AND child_id = ?`)
    .get(normalizedId, childId);
  if (!exists) {
    throw new AppError(404, '附件所属记录不存在', 'ATTACHMENT_OWNER_NOT_FOUND');
  }
  return { ownerId: normalizedId, entryDate: parseOptionalDate(entryDate, '附件日期') };
}
