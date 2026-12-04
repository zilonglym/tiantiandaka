import { Router } from 'express';
import { localDateString } from '../lib/date.js';
import { parseDate, parseDateRange, parseInteger } from '../lib/validation.js';
import {
  createKnowledgePoint,
  createWrongQuestion,
  deleteKnowledgePoint,
  deleteWrongQuestion,
  listKnowledgePoints,
  listWrongQuestions,
  updateKnowledgePoint,
  updateWrongQuestion
} from '../services/knowledge-service.js';
import {
  completeReview,
  getReviewSettings,
  getReviewSummary,
  listDueReviews,
  listReviewTrend,
  skipReview,
  updateReviewSettings
} from '../services/review-service.js';
import {
  createQuizQuestion,
  getDailyQuiz,
  listQuizQuestions,
  submitQuizAnswer,
  startDailyQuizRound,
  updateQuizQuestion
} from '../services/quiz-service.js';

/**
 * Register knowledge point, wrong question, review and daily quiz routes for one child.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{uploadsPath: string}} options Runtime paths.
 * @returns {import('express').Router} Router mounted under /children/:childId.
 */
export function createReviewRouter(database, { uploadsPath }) {
  const router = Router();

  router.get('/review/settings', (request, response) => {
    const settings = getReviewSettings(database, {
      childId: request.childId,
      userId: request.user.id
    });
    response.json({ code: 200, message: 'ok', data: settings });
  });

  router.patch('/review/settings', (request, response) => {
    const settings = updateReviewSettings(database, {
      childId: request.childId,
      patch: request.body ?? {},
      userId: request.user.id
    });
    response.json({ code: 200, message: '复习设置已保存', data: settings });
  });

  router.get('/reviews', (request, response) => {
    const date = parseDate(request.query.date ?? localDateString(), '日期');
    response.json({
      code: 200,
      message: 'ok',
      data: {
        date,
        summary: getReviewSummary(database, { childId: request.childId, date }),
        items: listDueReviews(database, { childId: request.childId, date })
      }
    });
  });

  router.get('/reviews/trend', (request, response) => {
    const { from, to } = parseDateRange(request.query, {
      defaultDays: 28,
      maxDays: 92,
      today: localDateString()
    });
    response.json({
      code: 200,
      message: 'ok',
      data: listReviewTrend(database, { childId: request.childId, from, to })
    });
  });

  router.post('/reviews/:planId/complete', (request, response) => {
    const body = request.body ?? {};
    const result = completeReview(database, {
      childId: request.childId,
      planId: parseInteger(request.params.planId, { field: '复习 ID', min: 1 }),
      result: body.result,
      date: parseDate(body.date ?? localDateString(), '日期'),
      clientUuid: body.clientUuid,
      version: body.version,
      userId: request.user.id
    });
    response.json({ code: 200, message: '复习已记录', data: result });
  });

  router.post('/reviews/:planId/skip', (request, response) => {
    const plan = skipReview(database, {
      childId: request.childId,
      planId: parseInteger(request.params.planId, { field: '复习 ID', min: 1 }),
      userId: request.user.id
    });
    response.json({ code: 200, message: '已跳过本次复习', data: plan });
  });

  router.get('/knowledge-points', (request, response) => {
    response.json({
      code: 200,
      message: 'ok',
      data: listKnowledgePoints(database, {
        childId: request.childId,
        subject: request.query.subject,
        status: request.query.status,
        query: request.query.query
      })
    });
  });

  router.post('/knowledge-points', (request, response) => {
    const result = createKnowledgePoint(database, {
      ...request.body,
      childId: request.childId,
      userId: request.user.id
    });
    response.status(result.duplicate ? 200 : 201).json({
      code: 200,
      message: result.duplicate ? '知识点已存在' : '知识点已加入复习计划',
      data: result
    });
  });

  router.patch('/knowledge-points/:knowledgePointId', (request, response) => {
    const knowledgePoint = updateKnowledgePoint(database, {
      childId: request.childId,
      knowledgePointId: parseInteger(request.params.knowledgePointId, { field: '知识点 ID', min: 1 }),
      patch: request.body ?? {},
      userId: request.user.id
    });
    response.json({ code: 200, message: '知识点已保存', data: knowledgePoint });
  });

  router.delete('/knowledge-points/:knowledgePointId', async (request, response) => {
    await deleteKnowledgePoint(database, {
      childId: request.childId,
      knowledgePointId: parseInteger(request.params.knowledgePointId, { field: '知识点 ID', min: 1 }),
      userId: request.user.id
    });
    response.json({ code: 200, message: '知识点已删除', data: null });
  });

  router.get('/wrong-questions', (request, response) => {
    response.json({
      code: 200,
      message: 'ok',
      data: listWrongQuestions(database, {
        childId: request.childId,
        status: request.query.status,
        subject: request.query.subject
      })
    });
  });

  router.post('/wrong-questions', (request, response) => {
    const result = createWrongQuestion(database, {
      ...request.body,
      childId: request.childId,
      userId: request.user.id
    });
    response.status(result.duplicate ? 200 : 201).json({
      code: 200,
      message: result.duplicate ? '错题已存在' : '错题已加入复习计划',
      data: result
    });
  });

  router.patch('/wrong-questions/:wrongQuestionId', (request, response) => {
    const wrongQuestion = updateWrongQuestion(database, {
      childId: request.childId,
      wrongQuestionId: parseInteger(request.params.wrongQuestionId, { field: '错题 ID', min: 1 }),
      patch: request.body ?? {},
      userId: request.user.id
    });
    response.json({ code: 200, message: '错题已保存', data: wrongQuestion });
  });

  router.delete('/wrong-questions/:wrongQuestionId', async (request, response) => {
    await deleteWrongQuestion(database, {
      childId: request.childId,
      wrongQuestionId: parseInteger(request.params.wrongQuestionId, { field: '错题 ID', min: 1 }),
      uploadsPath,
      userId: request.user.id
    });
    response.json({ code: 200, message: '错题已删除', data: null });
  });

  router.get('/quiz/questions', (request, response) => {
    response.json({
      code: 200,
      message: 'ok',
      data: listQuizQuestions(database, {
        childId: request.childId,
        subject: request.query.subject
      })
    });
  });

  router.post('/quiz/questions', (request, response) => {
    const result = createQuizQuestion(database, {
      ...request.body,
      childId: request.childId,
      userId: request.user.id
    });
    response.status(result.duplicate ? 200 : 201).json({
      code: 200,
      message: result.duplicate ? '题目已存在' : '题目已加入题库',
      data: result.question
    });
  });

  router.patch('/quiz/questions/:questionId', (request, response) => {
    const question = updateQuizQuestion(database, {
      childId: request.childId,
      questionId: parseInteger(request.params.questionId, { field: '题目 ID', min: 1 }),
      patch: request.body ?? {},
      userId: request.user.id
    });
    response.json({ code: 200, message: '题目已保存', data: question });
  });

  router.get('/quiz', (request, response) => {
    const date = parseDate(request.query.date ?? localDateString(), '日期');
    response.json({
      code: 200,
      message: 'ok',
      data: getDailyQuiz(database, { childId: request.childId, date, userId: request.user.id })
    });
  });

  router.post('/quiz/rounds', (request, response) => {
    const date = parseDate(request.body?.date ?? localDateString(), '日期');
    const round = startDailyQuizRound(database, {
      childId: request.childId,
      date,
      userId: request.user.id
    });
    response.status(201).json({ code: 200, message: '新一轮抽检已开始', data: round });
  });

  router.post('/quiz/attempts', (request, response) => {
    const body = request.body ?? {};
    const result = submitQuizAnswer(database, {
      childId: request.childId,
      questionId: parseInteger(body.questionId, { field: '题目 ID', min: 1 }),
      roundId: body.roundId === undefined
        ? undefined
        : parseInteger(body.roundId, { field: '抽检轮次 ID', min: 1 }),
      date: body.date ?? localDateString(),
      answer: body.answer,
      clientUuid: body.clientUuid,
      userId: request.user.id
    });
    response.json({
      code: 200,
      message: result.isCorrect ? '答对了' : '答错了，已加入错题本',
      data: result
    });
  });

  return router;
}
