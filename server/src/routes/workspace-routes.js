import { Router } from 'express';
import { AppError } from '../errors.js';
import { localDateString } from '../lib/date.js';
import { parseDate, parseDateRange, parseInteger } from '../lib/validation.js';
import { deleteAttachmentsForOwner } from '../services/attachment-service.js';
import { writeAudit } from '../services/audit-service.js';
import { getStarBalance, listLedger } from '../services/star-service.js';
import { getStats } from '../services/stats-service.js';
import {
  checkTask,
  backfillTaskDuration,
  createManualTask,
  getTaskRow,
  getWorkspace,
  uncheckTask,
  updateTask
} from '../services/task-service.js';

/**
 * Register workspace, task, star, and statistics routes for one child.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{uploadsPath: string}} options Runtime paths.
 * @returns {import('express').Router} Router mounted under /children/:childId.
 */
export function createWorkspaceRouter(database, { uploadsPath }) {
  const router = Router();
  const logSync = database.prepare(`
    INSERT INTO sync_log (child_id, user_id, action, detail_json, created_at)
    VALUES (?, ?, ?, ?, ?)
  `);

  router.get('/workspace', (request, response) => {
    const date = parseDate(request.query.date ?? localDateString(), '日期');
    const data = getWorkspace(database, {
      childId: request.childId,
      date,
      userId: request.user.id
    });
    logSync.run(
      request.childId,
      request.user.id,
      'workspace.pull',
      JSON.stringify({ date }),
      new Date().toISOString()
    );
    response.json({ code: 200, message: 'ok', data });
  });

  router.post('/tasks', (request, response) => {
    const body = request.body ?? {};
    const result = createManualTask(database, {
      childId: request.childId,
      date: body.date,
      title: body.title,
      stars: body.stars ?? 0,
      plannedMinutes: body.plannedMinutes ?? null,
      clientUuid: body.clientUuid,
      userId: request.user.id
    });
    response.status(result.created ? 201 : 200).json({
      code: 200,
      message: result.created ? '附加项已创建' : '附加项已存在',
      data: result.task
    });
  });

  router.patch('/tasks/:taskId', (request, response) => {
    const task = updateTask(database, {
      childId: request.childId,
      taskId: Number(request.params.taskId),
      patch: request.body ?? {},
      userId: request.user.id
    });
    response.json({ code: 200, message: '已保存', data: task });
  });

  router.patch('/tasks/:taskId/duration', (request, response) => {
    const task = backfillTaskDuration(database, {
      childId: request.childId,
      taskId: parseInteger(request.params.taskId, { field: '任务 ID', min: 1 }),
      durationSeconds: request.body?.durationSeconds,
      userId: request.user.id,
      isAdmin: request.user.isAdmin
    });
    response.json({ code: 200, message: '作业用时已补记', data: task });
  });

  router.post('/tasks/:taskId/check', (request, response) => {
    const body = request.body ?? {};
    const result = checkTask(database, {
      childId: request.childId,
      taskId: Number(request.params.taskId),
      clientUuid: body.clientUuid,
      note: body.note,
      durationSeconds: body.durationSeconds ?? null,
      finishedAt: body.finishedAt ?? null,
      userId: request.user.id
    });
    response.json({
      code: 200,
      message: result.duplicate ? '任务已完成' : '打卡成功',
      data: result.task
    });
  });

  router.post('/tasks/:taskId/uncheck', (request, response) => {
    const body = request.body ?? {};
    const result = uncheckTask(database, {
      childId: request.childId,
      taskId: Number(request.params.taskId),
      clientUuid: body.clientUuid,
      userId: request.user.id
    });
    response.json({
      code: 200,
      message: result.duplicate ? '任务未打卡' : '已撤销打卡',
      data: result.task
    });
  });

  router.delete('/tasks/:taskId', async (request, response) => {
    const taskId = parseInteger(request.params.taskId, { field: '任务 ID', min: 1 });
    const row = getTaskRow(database, { childId: request.childId, taskId });
    if (!row) {
      throw new AppError(404, '任务不存在', 'TASK_NOT_FOUND');
    }
    if (row.source !== 'manual') {
      throw new AppError(400, '仅附加项可以删除', 'TASK_NOT_DELETABLE');
    }
    if (row.status === 'done') {
      throw new AppError(400, '请先撤销打卡再删除', 'TASK_ALREADY_DONE');
    }

    await deleteAttachmentsForOwner(database, {
      childId: request.childId,
      ownerType: 'daily_task',
      ownerId: taskId,
      uploadsPath,
      userId: request.user.id
    });
    database.prepare('DELETE FROM daily_tasks WHERE id = ? AND child_id = ?')
      .run(taskId, request.childId);
    writeAudit(database, {
      childId: request.childId,
      userId: request.user.id,
      action: 'task.deleted',
      entityType: 'daily_task',
      entityId: taskId,
      detail: { title: row.title, date: row.task_date }
    });

    response.json({ code: 200, message: '附加项已删除', data: null });
  });

  router.get('/stars', (request, response) => {
    response.json({
      code: 200,
      message: 'ok',
      data: {
        balance: getStarBalance(database, request.childId),
        entries: listLedger(database, {
          childId: request.childId,
          from: request.query.from,
          to: request.query.to,
          limit: request.query.limit
        })
      }
    });
  });

  router.get('/stats', (request, response) => {
    const range = parseDateRange(request.query, {
      defaultDays: 14,
      maxDays: 92,
      today: localDateString()
    });
    response.json({
      code: 200,
      message: 'ok',
      data: getStats(database, { childId: request.childId, ...range })
    });
  });

  return router;
}
