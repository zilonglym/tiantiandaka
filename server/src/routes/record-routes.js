import { Router } from 'express';
import { localDateString } from '../lib/date.js';
import { parseDate, parseDateRange, parseInteger } from '../lib/validation.js';
import {
  createSport,
  deleteSport,
  listJournals,
  listSports,
  saveJournal,
  updateSport
} from '../services/record-service.js';

/**
 * Register growth journal and sports record routes for one child.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{uploadsPath: string}} options Runtime paths.
 * @returns {import('express').Router} Router mounted under /children/:childId.
 */
export function createRecordRouter(database, { uploadsPath }) {
  const router = Router();

  const resolveRange = (query) => parseDateRange(query, {
    defaultDays: 14,
    maxDays: 92,
    today: localDateString()
  });

  router.get('/journals', (request, response) => {
    const range = resolveRange(request.query);
    response.json({
      code: 200,
      message: 'ok',
      data: { range, entries: listJournals(database, { childId: request.childId, ...range }) }
    });
  });

  router.put('/journals/:date', (request, response) => {
    const body = request.body ?? {};
    const journal = saveJournal(database, {
      childId: request.childId,
      date: parseDate(request.params.date, '心得日期'),
      content: body.content,
      clientUuid: body.clientUuid,
      version: body.version === undefined ? undefined : parseInteger(body.version, { field: '版本号', min: 1 }),
      userId: request.user.id
    });
    response.json({ code: 200, message: '已保存', data: journal });
  });

  router.get('/sports', (request, response) => {
    const range = resolveRange(request.query);
    response.json({
      code: 200,
      message: 'ok',
      data: { range, records: listSports(database, { childId: request.childId, ...range }) }
    });
  });

  router.post('/sports', (request, response) => {
    const body = request.body ?? {};
    const result = createSport(database, {
      childId: request.childId,
      date: parseDate(body.date, '运动日期'),
      durationSeconds: body.durationSeconds ?? 0,
      goals: body.goals ?? 0,
      coachNote: body.coachNote ?? '',
      selfNote: body.selfNote ?? '',
      clientUuid: body.clientUuid,
      userId: request.user.id
    });
    response.status(result.created ? 201 : 200).json({
      code: 200,
      message: result.created ? '运动记录已保存' : '运动记录已存在',
      data: result.record
    });
  });

  router.patch('/sports/:recordId', (request, response) => {
    const record = updateSport(database, {
      childId: request.childId,
      recordId: parseInteger(request.params.recordId, { field: '记录 ID', min: 1 }),
      patch: request.body ?? {},
      userId: request.user.id
    });
    response.json({ code: 200, message: '已保存', data: record });
  });

  router.delete('/sports/:recordId', async (request, response) => {
    const recordId = parseInteger(request.params.recordId, { field: '记录 ID', min: 1 });
    await deleteSport(database, {
      childId: request.childId,
      recordId,
      uploadsPath,
      userId: request.user.id
    });
    response.json({ code: 200, message: '运动记录已删除', data: null });
  });

  return router;
}
