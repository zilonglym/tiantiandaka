import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import request from 'supertest';
import { createAccount } from '../src/auth/account-service.js';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/database/database.js';

const TODAY = '2026-12-01';

let database;
let app;
let uploadsPath;
let token;
let childId;
let temporaryRoot;

beforeEach(async () => {
  temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'tiantian-mvp2-'));
  uploadsPath = path.join(temporaryRoot, 'uploads');
  database = openDatabase(':memory:');
  app = createApp(database, { uploadsPath });
  const account = createAccount(database, {
    username: 'kid',
    password: 'a-secure-password-1',
    childName: '天天'
  });
  childId = account.childId;
  const login = await request(app)
    .post('/api/auth/login')
    .send({ username: 'kid', password: 'a-secure-password-1' })
    .expect(200);
  token = login.body.data.token;
});

afterEach(async () => {
  database.close();
  await rm(temporaryRoot, { recursive: true, force: true });
});

function auth() {
  return { Authorization: `Bearer ${token}` };
}

async function createKnowledgePoint(overrides = {}) {
  const response = await request(app)
    .post(`/api/children/${childId}/knowledge-points`)
    .set(auth())
    .send({
      subject: 'chinese',
      unit: '第五单元',
      title: '总分总结构',
      content: '先总说再分说最后总结',
      firstLearnedOn: TODAY,
      clientUuid: 'kp-test-0001',
      ...overrides
    })
    .expect((res) => {
      if (![200, 201].includes(res.status)) {
        throw new Error(`unexpected status ${res.status}: ${JSON.stringify(res.body)}`);
      }
    });
  return response.body.data;
}

test('a new knowledge point lands on the review calendar', async () => {
  const created = await createKnowledgePoint();

  assert.equal(created.knowledgePoint.mastery, 3);
  assert.equal(created.reviewPlan.dueOn, '2026-12-02');
  assert.equal(created.reviewPlan.stageIndex, 0);
  assert.equal(created.reviewPlan.intervalDays, 1);

  const list = await request(app)
    .get(`/api/children/${childId}/knowledge-points`)
    .set(auth())
    .expect(200);
  assert.equal(list.body.data.length, 1);
  assert.equal(list.body.data[0].nextReviewOn, '2026-12-02');
});

test('due reviews appear on the due date and advance the Ebbinghaus interval', async () => {
  await createKnowledgePoint();

  const before = await request(app)
    .get(`/api/children/${childId}/reviews`)
    .query({ date: TODAY })
    .set(auth())
    .expect(200);
  assert.equal(before.body.data.items.length, 0);

  const due = await request(app)
    .get(`/api/children/${childId}/reviews`)
    .query({ date: '2026-12-02' })
    .set(auth())
    .expect(200);
  assert.equal(due.body.data.items.length, 1);
  assert.equal(due.body.data.items[0].targetType, 'knowledge_point');
  assert.equal(due.body.data.items[0].target.title, '总分总结构');
  assert.equal(due.body.data.items[0].overdueDays, 0);

  const plan = due.body.data.items[0];
  const completed = await request(app)
    .post(`/api/children/${childId}/reviews/${plan.id}/complete`)
    .set(auth())
    .send({ result: 'recalled', date: '2026-12-02', clientUuid: 'rp-complete-0001' })
    .expect(200);

  assert.equal(completed.body.data.plan.status, 'done');
  assert.equal(completed.body.data.mastery, 4);
  assert.equal(completed.body.data.nextPlan.stageIndex, 1);
  assert.equal(completed.body.data.nextPlan.intervalDays, 2);
  assert.equal(completed.body.data.nextPlan.dueOn, '2026-12-04');
});

test('forgetting a review drops mastery and restarts the shortest interval', async () => {
  await createKnowledgePoint();
  const due = await request(app)
    .get(`/api/children/${childId}/reviews`)
    .query({ date: '2026-12-05' })
    .set(auth())
    .expect(200);
  const plan = due.body.data.items[0];
  assert.equal(plan.overdueDays, 3);

  const completed = await request(app)
    .post(`/api/children/${childId}/reviews/${plan.id}/complete`)
    .set(auth())
    .send({ result: 'forgot', date: '2026-12-05', clientUuid: 'rp-forgot-0001' })
    .expect(200);

  assert.equal(completed.body.data.mastery, 1);
  assert.equal(completed.body.data.nextPlan.intervalDays, 1);
  assert.equal(completed.body.data.nextPlan.dueOn, '2026-12-06');
});

test('the daily quiz picks risky questions, grades them and pushes mistakes into the wrong-question loop', async () => {
  await createKnowledgePoint();
  const question = await request(app)
    .post(`/api/children/${childId}/quiz/questions`)
    .set(auth())
    .send({
      subject: 'chinese',
      type: 'choice',
      stem: '《秋天的雨》主要用了什么修辞？',
      options: ['比喻', '排比', '反问'],
      answer: '比喻',
      explanation: '把秋雨比作钥匙。',
      clientUuid: 'quiz-q-0001'
    })
    .expect(201);
  assert.equal(question.body.data.options.length, 3);

  const second = await request(app)
    .post(`/api/children/${childId}/quiz/questions`)
    .set(auth())
    .send({
      subject: 'math',
      type: 'fill',
      stem: '24 ÷ 6 = ?',
      answer: '4',
      clientUuid: 'quiz-q-0002'
    })
    .expect(201);

  const daily = await request(app)
    .get(`/api/children/${childId}/quiz`)
    .query({ date: TODAY })
    .set(auth())
    .expect(200);
  assert.equal(daily.body.data.summary.target, 3);
  assert.equal(daily.body.data.questions.length, 2);
  assert.equal(daily.body.data.questions[0].answer, undefined, 'answers must not leak to the client');

  const wrong = await request(app)
    .post(`/api/children/${childId}/quiz/attempts`)
    .set(auth())
    .send({
      questionId: question.body.data.id,
      date: TODAY,
      answer: '排比',
      clientUuid: 'quiz-attempt-0001'
    })
    .expect(200);
  assert.equal(wrong.body.data.isCorrect, false);
  assert.equal(wrong.body.data.correctAnswer, '比喻');
  assert.ok(wrong.body.data.wrongQuestionId);

  const right = await request(app)
    .post(`/api/children/${childId}/quiz/attempts`)
    .set(auth())
    .send({
      questionId: second.body.data.id,
      date: TODAY,
      answer: '4',
      clientUuid: 'quiz-attempt-0002'
    })
    .expect(200);
  assert.equal(right.body.data.isCorrect, true);

  const wrongQuestions = await request(app)
    .get(`/api/children/${childId}/wrong-questions`)
    .set(auth())
    .expect(200);
  assert.equal(wrongQuestions.body.data.length, 1);
  assert.equal(wrongQuestions.body.data[0].reason, '抽检答错');
  assert.equal(wrongQuestions.body.data[0].nextReviewOn, '2026-12-02');

  const repeat = await request(app)
    .get(`/api/children/${childId}/quiz`)
    .query({ date: TODAY })
    .set(auth())
    .expect(200);
  assert.equal(repeat.body.data.summary.answered, 2);
  assert.equal(repeat.body.data.summary.correct, 1);

  // 已答列表要区分「孩子写的答案」和「标准答案」，两者同名列时容易被覆盖。
  const wrongEntry = repeat.body.data.answered.find((item) => item.isCorrect === false);
  assert.equal(wrongEntry.answer, '排比');
  assert.equal(wrongEntry.correctAnswer, '比喻');
  const rightEntry = repeat.body.data.answered.find((item) => item.isCorrect === true);
  assert.equal(rightEntry.answer, '4');
  assert.equal(rightEntry.correctAnswer, '4');
});

test('wrong questions follow their own curve and return to the main loop', async () => {
  const created = await request(app)
    .post(`/api/children/${childId}/wrong-questions`)
    .set(auth())
    .send({
      subject: 'math',
      question: '一页举一反三第 3 题',
      answer: '12',
      analysis: '先算括号',
      reason: '看错符号',
      wrongOn: TODAY,
      clientUuid: 'wq-test-0001'
    })
    .expect(201);
  assert.equal(created.body.data.reviewPlan.intervalDays, 1);
  assert.equal(created.body.data.reviewPlan.dueOn, '2026-12-02');

  const mastered = await request(app)
    .patch(`/api/children/${childId}/wrong-questions/${created.body.data.wrongQuestion.id}`)
    .set(auth())
    .send({ status: 'mastered', mastery: 5 })
    .expect(200);
  assert.equal(mastered.body.data.status, 'mastered');

  const due = await request(app)
    .get(`/api/children/${childId}/reviews`)
    .query({ date: '2026-12-03' })
    .set(auth())
    .expect(200);
  assert.equal(due.body.data.items.length, 0, 'mastered questions leave the queue');
});

test('review settings can shorten the curve for a child', async () => {
  await createKnowledgePoint();

  const updated = await request(app)
    .patch(`/api/children/${childId}/review/settings`)
    .set(auth())
    .send({ knowledgeIntervals: '2,5,10', dailyQuizSize: 5 })
    .expect(200);
  assert.deepEqual(updated.body.data.knowledgeIntervals, [2, 5, 10]);
  assert.equal(updated.body.data.dailyQuizSize, 5);

  const created = await createKnowledgePoint({
    title: '过渡句',
    clientUuid: 'kp-test-0002'
  });
  assert.equal(created.reviewPlan.dueOn, '2026-12-03');
});

test('daily quiz size can go up to 30 and the extra questions are actually served', async () => {
  for (let index = 0; index < 25; index += 1) {
    await request(app)
      .post(`/api/children/${childId}/quiz/questions`)
      .set(auth())
      .send({
        subject: 'math',
        type: 'fill',
        stem: `${index + 1} + ${index + 1} = ?`,
        answer: String((index + 1) * 2),
        clientUuid: `quiz-bulk-${index}-0001`
      })
      .expect(201);
  }

  const updated = await request(app)
    .patch(`/api/children/${childId}/review/settings`)
    .set(auth())
    .send({ dailyQuizSize: 20 })
    .expect(200);
  assert.equal(updated.body.data.dailyQuizSize, 20);

  const daily = await request(app)
    .get(`/api/children/${childId}/quiz`)
    .query({ date: TODAY })
    .set(auth())
    .expect(200);
  assert.equal(daily.body.data.summary.target, 20);
  assert.equal(daily.body.data.questions.length, 20);

  const maxed = await request(app)
    .patch(`/api/children/${childId}/review/settings`)
    .set(auth())
    .send({ dailyQuizSize: 30 })
    .expect(200);
  assert.equal(maxed.body.data.dailyQuizSize, 30);

  const tooMany = await request(app)
    .patch(`/api/children/${childId}/review/settings`)
    .set(auth())
    .send({ dailyQuizSize: 31 })
    .expect(400);
  assert.equal(tooMany.body.code, 'INVALID_NUMBER');

  const zero = await request(app)
    .patch(`/api/children/${childId}/review/settings`)
    .set(auth())
    .send({ dailyQuizSize: 0 })
    .expect(400);
  assert.equal(zero.body.code, 'INVALID_NUMBER');

  const persisted = await request(app)
    .get(`/api/children/${childId}/review/settings`)
    .set(auth())
    .expect(200);
  assert.equal(persisted.body.data.dailyQuizSize, 30);
});
