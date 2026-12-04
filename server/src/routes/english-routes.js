import { Router } from 'express';
import { localDateString } from '../lib/date.js';
import { parseInteger } from '../lib/validation.js';
import {
  createWord,
  deleteWord,
  generateWeekTasks,
  getDailyWords,
  getMorningReading,
  importWords,
  listWordCategories,
  listWeekTemplates,
  listWords,
  updateWeekTemplate,
  updateWord
} from '../services/english-service.js';

/**
 * Register English word, weekly template and morning reading routes for one child.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @returns {import('express').Router} Router mounted under /children/:childId.
 */
export function createEnglishRouter(database) {
  const router = Router();

  router.get('/english/categories', (_request, response) => {
    response.json({
      code: 200,
      message: 'ok',
      data: listWordCategories(database)
    });
  });

  router.get('/english/words', (request, response) => {
    response.json({
      code: 200,
      message: 'ok',
      data: listWords(database, {
        childId: request.childId,
        status: request.query.status,
        scope: request.query.scope,
        query: request.query.query
      })
    });
  });

  router.post('/english/words', (request, response) => {
    const result = createWord(database, {
      ...request.body,
      childId: request.childId,
      userId: request.user.id
    });
    response.status(result.duplicate ? 200 : 201).json({
      code: 200,
      message: result.duplicate ? '单词已存在' : '单词已保存',
      data: result.word
    });
  });

  router.post('/english/words/import', (request, response) => {
    const body = request.body ?? {};
    const result = importWords(database, {
      childId: request.childId,
      text: body.text,
      format: body.format,
      scope: body.scope,
      status: body.status,
      userId: request.user.id
    });
    const notes = [];
    if (result.skipped) {
      notes.push(`跳过 ${result.skipped} 个重复`);
    }
    if (result.invalid) {
      notes.push(`${result.invalid} ${result.format === 'json' ? '项' : '行'}格式不对已忽略`);
    }
    response.json({
      code: 200,
      message: `已导入 ${result.created} 个单词${notes.length ? `，${notes.join('，')}` : ''}`,
      data: result
    });
  });

  router.patch('/english/words/:wordId', (request, response) => {
    const word = updateWord(database, {
      childId: request.childId,
      wordId: parseInteger(request.params.wordId, { field: '单词 ID', min: 1 }),
      patch: request.body ?? {},
      userId: request.user.id
    });
    response.json({ code: 200, message: '单词已保存', data: word });
  });

  router.delete('/english/words/:wordId', (request, response) => {
    deleteWord(database, {
      childId: request.childId,
      wordId: parseInteger(request.params.wordId, { field: '单词 ID', min: 1 }),
      userId: request.user.id
    });
    response.json({ code: 200, message: '单词已删除', data: null });
  });

  router.get('/english/daily', (request, response) => {
    response.json({
      code: 200,
      message: 'ok',
      data: getDailyWords(database, {
        childId: request.childId,
        date: request.query.date ?? localDateString(),
        userId: request.user.id
      })
    });
  });

  router.get('/english/templates', (request, response) => {
    response.json({
      code: 200,
      message: 'ok',
      data: listWeekTemplates(database, {
        childId: request.childId,
        kind: request.query.kind,
        userId: request.user.id
      })
    });
  });

  router.patch('/english/templates/:templateId', (request, response) => {
    const template = updateWeekTemplate(database, {
      childId: request.childId,
      templateId: parseInteger(request.params.templateId, { field: '模板 ID', min: 1 }),
      patch: request.body ?? {},
      userId: request.user.id
    });
    response.json({ code: 200, message: '模板已保存', data: template });
  });

  router.post('/english/week-tasks', (request, response) => {
    const body = request.body ?? {};
    const result = generateWeekTasks(database, {
      childId: request.childId,
      startDate: body.startDate,
      userId: request.user.id
    });
    response.json({
      code: 200,
      message: `已生成本周 ${result.created.length} 条英语任务`,
      data: result
    });
  });

  router.get('/english/morning-reading', (request, response) => {
    response.json({
      code: 200,
      message: 'ok',
      data: getMorningReading(database, {
        childId: request.childId,
        date: request.query.date ?? localDateString(),
        userId: request.user.id
      })
    });
  });

  return router;
}
