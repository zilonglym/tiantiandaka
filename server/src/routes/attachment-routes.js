import { Router } from 'express';
import multer from 'multer';
import { AppError } from '../errors.js';
import { parseInteger, parseClientUuid } from '../lib/validation.js';
import {
  MAX_ATTACHMENT_BYTES,
  deleteAttachment,
  getAttachmentRow,
  listAttachments,
  readAttachmentFile,
  saveAttachment
} from '../services/attachment-service.js';

/**
 * Register attachment upload, listing, download, and deletion routes.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{uploadsPath: string}} options Runtime paths.
 * @returns {import('express').Router} Router mounted under /children/:childId.
 */
export function createAttachmentRouter(database, { uploadsPath }) {
  const router = Router();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_ATTACHMENT_BYTES, files: 1 }
  });

  router.get('/attachments', (request, response) => {
    const ownerId = request.query.ownerId === undefined
      ? undefined
      : parseInteger(request.query.ownerId, { field: '归属记录 ID', min: 1 });

    response.json({
      code: 200,
      message: 'ok',
      data: listAttachments(database, {
        childId: request.childId,
        ownerType: request.query.ownerType,
        ownerId,
        date: request.query.date
      })
    });
  });

  router.post('/attachments', upload.single('file'), async (request, response) => {
    if (!request.file) {
      throw new AppError(400, '请选择要上传的文件', 'FILE_REQUIRED');
    }
    const body = request.body ?? {};
    if (!body.ownerType) {
      throw new AppError(400, '缺少附件归属类型', 'INVALID_ATTACHMENT_OWNER');
    }

    const attachment = await saveAttachment(database, {
      childId: request.childId,
      userId: request.user.id,
      uploadsPath,
      ownerType: body.ownerType,
      ownerId: body.ownerId === undefined || body.ownerId === ''
        ? null
        : parseInteger(body.ownerId, { field: '归属记录 ID', min: 1 }),
      entryDate: body.entryDate ?? null,
      clientUuid: parseClientUuid(body.clientUuid),
      file: request.file
    });

    response.status(201).json({ code: 200, message: '附件已上传', data: attachment });
  });

  router.get('/attachments/:attachmentId/file', async (request, response) => {
    const attachmentId = parseInteger(request.params.attachmentId, { field: '附件 ID', min: 1 });
    const row = getAttachmentRow(database, { childId: request.childId, attachmentId });
    if (!row) {
      throw new AppError(404, '附件不存在', 'ATTACHMENT_NOT_FOUND');
    }

    const content = await readAttachmentFile(uploadsPath, row);
    response.setHeader('Content-Type', row.mime_type);
    response.setHeader(
      'Content-Disposition',
      `inline; filename*=UTF-8''${encodeURIComponent(row.original_name)}`
    );
    response.setHeader('Cache-Control', 'private, max-age=3600');
    response.send(content);
  });

  router.delete('/attachments/:attachmentId', async (request, response) => {
    const attachmentId = parseInteger(request.params.attachmentId, { field: '附件 ID', min: 1 });
    await deleteAttachment(database, {
      childId: request.childId,
      attachmentId,
      userId: request.user.id,
      uploadsPath
    });
    response.json({ code: 200, message: '附件已删除', data: null });
  });

  return router;
}
