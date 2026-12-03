import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import request from 'supertest';
import { createAccount } from '../src/auth/account-service.js';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/database/database.js';

const MONDAY = '2026-11-30';

let database;
let app;
let uploadsPath;
let token;
let childId;
let temporaryRoot;

beforeEach(async () => {
  temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'tiantian-mvp2-extra-'));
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

test('english words import in bulk and the daily picker follows the new-3 old-2 rule', async () => {
  const imported = await request(app)
    .post(`/api/children/${childId}/english/words/import`)
    .set(auth())
    .send({
      scope: 'extra',
      text: 'apple,苹果,I eat an apple,我吃苹果\nbanana,香蕉\ncherry,樱桃\ndate,日期\nfig,无花果',
      status: 'new'
    })
    .expect(200);
  assert.equal(imported.body.data.created, 5);

  const duplicate = await request(app)
    .post(`/api/children/${childId}/english/words/import`)
    .set(auth())
    .send({ scope: 'extra', text: 'apple,苹果\nkiwi,猕猴桃' })
    .expect(200);
  assert.equal(duplicate.body.data.created, 1);
  assert.equal(duplicate.body.data.skipped, 1);

  const daily = await request(app)
    .get(`/api/children/${childId}/english/daily`)
    .query({ date: MONDAY })
    .set(auth())
    .expect(200);
  assert.equal(daily.body.data.newWords.length, 3);
  assert.equal(daily.body.data.reviewWords.length, 0);
  assert.equal(daily.body.data.quota.newPerDay, 3);

  const first = daily.body.data.newWords[0];
  await request(app)
    .patch(`/api/children/${childId}/english/words/${first.id}`)
    .set(auth())
    .send({ status: 'learning', markWrong: true })
    .expect(200);

  const afterLearning = await request(app)
    .get(`/api/children/${childId}/english/daily`)
    .query({ date: MONDAY })
    .set(auth())
    .expect(200);
  assert.equal(afterLearning.body.data.reviewWords.length, 1);
  assert.equal(afterLearning.body.data.reviewWords[0].word, 'apple');
  assert.equal(afterLearning.body.data.reviewWords[0].wrongCount, 1);
});

test('the weekly template seeds seven study days and generates daily tasks once', async () => {
  const templates = await request(app)
    .get(`/api/children/${childId}/english/templates`)
    .set(auth())
    .expect(200);
  assert.equal(templates.body.data.filter((row) => row.kind === 'study').length, 7);
  assert.equal(templates.body.data.filter((row) => row.kind === 'morning').length, 7);

  const generated = await request(app)
    .post(`/api/children/${childId}/english/week-tasks`)
    .set(auth())
    .send({ startDate: MONDAY })
    .expect(200);
  assert.equal(generated.body.data.created.length, 7);
  assert.equal(generated.body.data.from, MONDAY);
  assert.equal(generated.body.data.to, '2026-12-06');

  const again = await request(app)
    .post(`/api/children/${childId}/english/week-tasks`)
    .set(auth())
    .send({ startDate: MONDAY })
    .expect(200);
  assert.equal(again.body.data.created.length, 0);
  assert.equal(again.body.data.skipped, 7);

  const workspace = await request(app)
    .get(`/api/children/${childId}/workspace`)
    .query({ date: MONDAY })
    .set(auth())
    .expect(200);
  const weekly = workspace.body.data.tasks.filter((task) => task.subject === 'weekly_plan');
  assert.equal(weekly.length, 1);
  assert.match(weekly[0].title, /作业第 1 份/);
  assert.equal(weekly[0].plannedMinutes, 25);
});

test('morning reading assembles template, due knowledge points and words into a 10 minute list', async () => {
  await request(app)
    .post(`/api/children/${childId}/english/words/import`)
    .set(auth())
    .send({ text: 'apple,苹果\nbanana,香蕉\ncherry,樱桃', scope: 'extra' })
    .expect(200);

  await request(app)
    .post(`/api/children/${childId}/knowledge-points`)
    .set(auth())
    .send({
      subject: 'english',
      title: 'How many apples?',
      content: '询问数量的句型',
      firstLearnedOn: '2026-11-29',
      clientUuid: 'kp-reading-0001'
    })
    .expect(201);

  const reading = await request(app)
    .get(`/api/children/${childId}/english/morning-reading`)
    .query({ date: MONDAY })
    .set(auth())
    .expect(200);

  const kinds = reading.body.data.items.map((item) => item.kind);
  assert.ok(kinds.includes('template'));
  assert.ok(kinds.includes('words'));
  assert.ok(kinds.includes('knowledge'));
  assert.equal(reading.body.data.weekdayLabel, '周一');
  assert.ok(reading.body.data.totalMinutes >= 10);
});

test('chinese training check-ins can be recorded once per day with weekly and monthly charts', async () => {
  const saved = await request(app)
    .put(`/api/children/${childId}/training/checkins`)
    .set(auth())
    .send({
      date: MONDAY,
      teacherContent: '背诵《望庐山瀑布》，朗读打卡录音',
      note: '录音已上传',
      clientUuid: 'train-test-0001'
    })
    .expect(200);
  assert.equal(saved.body.data.date, MONDAY);

  await request(app)
    .put(`/api/children/${childId}/training/checkins`)
    .set(auth())
    .send({
      date: '2026-12-01',
      teacherContent: '课外阅读 30 分钟',
      clientUuid: 'train-test-0002'
    })
    .expect(200);

  const list = await request(app)
    .get(`/api/children/${childId}/training/checkins`)
    .query({ from: MONDAY, to: '2026-12-06' })
    .set(auth())
    .expect(200);
  assert.equal(list.body.data.length, 2);

  const weekly = await request(app)
    .get(`/api/children/${childId}/training/stats`)
    .query({ granularity: 'week', date: '2026-12-01' })
    .set(auth())
    .expect(200);
  assert.equal(weekly.body.data.granularity, 'week');
  assert.equal(weekly.body.data.buckets.length, 4);
  assert.equal(weekly.body.data.total, 2);

  const monthly = await request(app)
    .get(`/api/children/${childId}/training/stats`)
    .query({ granularity: 'month', date: '2026-12-01' })
    .set(auth())
    .expect(200);
  assert.equal(monthly.body.data.buckets.length, 6);
  assert.equal(monthly.body.data.total, 2);
});

test('structured preview plans generate checkable tasks without duplicates', async () => {
  const plan = await request(app)
    .post(`/api/children/${childId}/preview-plans`)
    .set(auth())
    .send({
      subject: 'chinese',
      grade: '三年级',
      textbook: '人教版',
      unit: '第五单元',
      lesson: '我们眼中的缤纷世界',
      objectives: '能说出观察顺序',
      tasks: [
        { title: '读课文 2 遍', minutes: 8 },
        { title: '圈出生字并注音', minutes: 6 }
      ],
      planDate: MONDAY,
      clientUuid: 'preview-test-0001'
    })
    .expect(201);
  assert.equal(plan.body.data.tasks.length, 2);
  assert.equal(plan.body.data.status, 'draft');

  const applied = await request(app)
    .post(`/api/children/${childId}/preview-plans/${plan.body.data.id}/apply`)
    .set(auth())
    .expect(200);
  assert.equal(applied.body.data.created.length, 2);
  assert.equal(applied.body.data.plan.status, 'applied');

  const again = await request(app)
    .post(`/api/children/${childId}/preview-plans/${plan.body.data.id}/apply`)
    .set(auth())
    .expect(200);
  assert.equal(again.body.data.created.length, 0);
  assert.equal(again.body.data.skipped, 2);

  const workspace = await request(app)
    .get(`/api/children/${childId}/workspace`)
    .query({ date: MONDAY })
    .set(auth())
    .expect(200);
  const previewTasks = workspace.body.data.tasks.filter((task) => task.title.startsWith('预习：'));
  assert.equal(previewTasks.length, 2);
  assert.equal(previewTasks[0].origin, 'preview');

  const rejected = await request(app)
    .post(`/api/children/${childId}/preview-plans`)
    .set(auth())
    .send({
      subject: 'chinese',
      lesson: '空的计划',
      tasks: [],
      planDate: MONDAY,
      clientUuid: 'preview-test-0002'
    })
    .expect(400);
  assert.equal(rejected.body.code, 'INVALID_PREVIEW_TASKS');
});

test('export v2 round-trips the review loop into another child', async () => {
  await request(app)
    .post(`/api/children/${childId}/knowledge-points`)
    .set(auth())
    .send({
      subject: 'chinese',
      title: '总起句',
      content: '开头点题',
      firstLearnedOn: MONDAY,
      clientUuid: 'kp-export-0001'
    })
    .expect(201);

  await request(app)
    .post(`/api/children/${childId}/wrong-questions`)
    .set(auth())
    .send({
      subject: 'math',
      question: '13 × 4 = ?',
      answer: '52',
      reason: '进位忘记',
      wrongOn: MONDAY,
      clientUuid: 'wq-export-0001'
    })
    .expect(201);

  await request(app)
    .put(`/api/children/${childId}/training/checkins`)
    .set(auth())
    .send({
      date: MONDAY,
      teacherContent: '朗读打卡',
      clientUuid: 'train-export-0001'
    })
    .expect(200);

  const archive = await request(app)
    .get(`/api/children/${childId}/export`)
    .query({ from: MONDAY, to: MONDAY })
    .set(auth())
    .buffer(true)
    .parse((response, callback) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => callback(null, Buffer.concat(chunks)));
    })
    .expect(200);

  const sibling = createAccount(database, {
    username: 'sibling',
    password: 'a-secure-password-2',
    childName: '弟弟'
  });
  const siblingLogin = await request(app)
    .post('/api/auth/login')
    .send({ username: 'sibling', password: 'a-secure-password-2' })
    .expect(200);
  const siblingAuth = { Authorization: `Bearer ${siblingLogin.body.data.token}` };

  const imported = await request(app)
    .post(`/api/children/${sibling.childId}/import`)
    .set(siblingAuth)
    .attach('file', archive.body, {
      filename: 'backup.zip',
      contentType: 'application/zip'
    })
    .expect(200);

  assert.equal(imported.body.data.knowledgePoints, 1);
  assert.equal(imported.body.data.wrongQuestions, 1);
  assert.equal(imported.body.data.reviewPlans, 2);
  assert.equal(imported.body.data.trainingCheckins, 1);

  const restored = await request(app)
    .get(`/api/children/${sibling.childId}/knowledge-points`)
    .set(siblingAuth)
    .expect(200);
  assert.equal(restored.body.data.length, 1);
  assert.equal(restored.body.data[0].title, '总起句');
  assert.equal(restored.body.data[0].nextReviewOn, '2026-12-01');
});
