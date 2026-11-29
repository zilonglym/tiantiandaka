import { Router } from 'express';
import multer from 'multer';
import { AppError } from '../errors.js';
import { localDateString } from '../lib/date.js';
import { parseDateRange } from '../lib/validation.js';
import { buildExportArchive } from '../services/export-service.js';
import { importArchive } from '../services/import-service.js';

const MAX_IMPORT_BYTES = 100 * 1024 * 1024;

/**
 * Register ZIP export and import routes for one child.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{uploadsPath: string, appVersion: string}} options Runtime paths and version.
 * @returns {import('express').Router} Router mounted under /children/:childId.
 */
export function createDataRouter(database, { uploadsPath, appVersion }) {
  const router = Router();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_IMPORT_BYTES, files: 1 }
  });

  router.get('/export', async (request, response) => {
    const range = parseDateRange(request.query, {
      defaultDays: 7,
      maxDays: 92,
      today: localDateString()
    });
    const archive = await buildExportArchive(database, {
      childId: request.childId,
      from: range.from,
      to: range.to,
      uploadsPath,
      appVersion
    });

    response.setHeader('Content-Type', 'application/zip');
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="tiantian-export.zip"; filename*=UTF-8''${encodeURIComponent(archive.fileName)}`
    );
    response.setHeader('Cache-Control', 'no-store');
    response.send(archive.buffer);
  });

  router.post('/import', upload.single('file'), async (request, response) => {
    if (!request.file) {
      throw new AppError(400, '请选择要导入的 ZIP 文件', 'FILE_REQUIRED');
    }
    const counts = await importArchive(database, {
      childId: request.childId,
      userId: request.user.id,
      uploadsPath,
      buffer: request.file.buffer
    });
    response.json({ code: 200, message: '导入完成', data: counts });
  });

  return router;
}
