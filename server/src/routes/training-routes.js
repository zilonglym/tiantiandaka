import { Router } from 'express';
import { localDateString } from '../lib/date.js';
import { parseDateRange, parseInteger } from '../lib/validation.js';
import {
  deleteTrainingCheckin,
  getTrainingStats,
  listTrainingCheckins,
  saveTrainingCheckin
} from '../services/training-service.js';
import {
  applyPreviewPlan,
  createPreviewPlan,
  deletePreviewPlan,
  listPreviewPlans,
  updatePreviewPlan
} from '../services/preview-service.js';

/**
 * Register Chinese training check-in and preview plan routes for one child.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{uploadsPath: string}} options Runtime paths.
 * @returns {import('express').Router} Router mounted under /children/:childId.
 */
export function createTrainingRouter(database, { uploadsPath }) {
  const router = Router();

  router.get('/training/checkins', (request, response) => {
    const { from, to } = parseDateRange(request.query, {
      defaultDays: 28,
      maxDays: 180,
      today: localDateString()
    });
    response.json({
      code: 200,
      message: 'ok',
      data: listTrainingCheckins(database, { childId: request.childId, from, to })
    });
  });

  router.put('/training/checkins', (request, response) => {
    const body = request.body ?? {};
    const checkin = saveTrainingCheckin(database, {
      childId: request.childId,
      date: body.date,
      teacherContent: body.teacherContent,
      note: body.note,
      clientUuid: body.clientUuid,
      version: body.version,
      userId: request.user.id
    });
    response.json({ code: 200, message: '培训打卡已保存', data: checkin });
  });

  router.delete('/training/checkins/:checkinId', async (request, response) => {
    await deleteTrainingCheckin(database, {
      childId: request.childId,
      checkinId: parseInteger(request.params.checkinId, { field: '打卡 ID', min: 1 }),
      uploadsPath,
      userId: request.user.id
    });
    response.json({ code: 200, message: '打卡已删除', data: null });
  });

  router.get('/training/stats', (request, response) => {
    const granularity = request.query.granularity === 'month' ? 'month' : 'week';
    response.json({
      code: 200,
      message: 'ok',
      data: getTrainingStats(database, {
        childId: request.childId,
        granularity,
        today: request.query.date
      })
    });
  });

  router.get('/preview-plans', (request, response) => {
    const { from, to } = parseDateRange(request.query, {
      defaultDays: 28,
      maxDays: 180,
      today: localDateString()
    });
    response.json({
      code: 200,
      message: 'ok',
      data: listPreviewPlans(database, { childId: request.childId, from, to })
    });
  });

  router.post('/preview-plans', (request, response) => {
    const result = createPreviewPlan(database, {
      ...request.body,
      childId: request.childId,
      userId: request.user.id
    });
    response.status(result.duplicate ? 200 : 201).json({
      code: 200,
      message: result.duplicate ? '预习计划已存在' : '预习计划已创建',
      data: result.plan
    });
  });

  router.patch('/preview-plans/:planId', (request, response) => {
    const plan = updatePreviewPlan(database, {
      childId: request.childId,
      planId: parseInteger(request.params.planId, { field: '计划 ID', min: 1 }),
      patch: request.body ?? {},
      userId: request.user.id
    });
    response.json({ code: 200, message: '预习计划已保存', data: plan });
  });

  router.post('/preview-plans/:planId/apply', (request, response) => {
    const result = applyPreviewPlan(database, {
      childId: request.childId,
      planId: parseInteger(request.params.planId, { field: '计划 ID', min: 1 }),
      userId: request.user.id
    });
    response.json({
      code: 200,
      message: `已生成 ${result.created.length} 条预习任务`,
      data: result
    });
  });

  router.delete('/preview-plans/:planId', (request, response) => {
    deletePreviewPlan(database, {
      childId: request.childId,
      planId: parseInteger(request.params.planId, { field: '计划 ID', min: 1 }),
      userId: request.user.id
    });
    response.json({ code: 200, message: '预习计划已删除', data: null });
  });

  return router;
}
