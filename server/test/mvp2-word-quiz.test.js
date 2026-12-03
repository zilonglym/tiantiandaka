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
  temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'tiantian-word-quiz-'));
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

async function importWords(text) {
  return request(app)
    .post(`/api/children/${childId}/english/words/import`)
    .set(auth())
    .send({ text, scope: 'extra' })
    .expect(200);
}

test('imported words automatically become quiz questions with meaning options', async () => {
  await importWords('apple,苹果\nbanana,香蕉\ncherry,樱桃\ndog,狗');

  const bank = await request(app)
    .get(`/api/children/${childId}/quiz/questions`)
    .set(auth())
    .expect(200);
  assert.equal(bank.body.data.length, 4);
  assert.ok(bank.body.data.every((question) => question.source === 'word'));
  assert.ok(bank.body.data.every((question) => question.type === 'choice'));
  assert.ok(bank.body.data.every((question) => question.options.length === 4));

  const daily = await request(app)
    .get(`/api/children/${childId}/quiz`)
    .query({ date: MONDAY })
    .set(auth())
    .expect(200);
  assert.equal(daily.body.data.questions.length, 3, 'daily quiz size still wins');
  assert.ok(daily.body.data.questions.every((question) => question.source === 'word'));
  assert.ok(daily.body.data.questions.every((question) => question.answer === undefined));
});

test('a word question can be answered and a wrong answer flows into the wrong-question loop', async () => {
  await importWords('apple,苹果\nbanana,香蕉\ncherry,樱桃');

  const daily = await request(app)
    .get(`/api/children/${childId}/quiz`)
    .query({ date: MONDAY })
    .set(auth())
    .expect(200);
  const question = daily.body.data.questions[0];

  const bank = await request(app)
    .get(`/api/children/${childId}/quiz/questions`)
    .set(auth())
    .expect(200);
  const full = bank.body.data.find((item) => item.id === question.id);

  const wrongAnswer = full.options.find((option) => option !== full.answer);
  const attempt = await request(app)
    .post(`/api/children/${childId}/quiz/attempts`)
    .set(auth())
    .send({
      questionId: question.id,
      date: MONDAY,
      answer: wrongAnswer,
      clientUuid: 'word-quiz-attempt-0001'
    })
    .expect(200);
  assert.equal(attempt.body.data.isCorrect, false);
  assert.equal(attempt.body.data.correctAnswer, full.answer);

  const wrongQuestions = await request(app)
    .get(`/api/children/${childId}/wrong-questions`)
    .set(auth())
    .expect(200);
  assert.equal(wrongQuestions.body.data.length, 1);
  assert.equal(wrongQuestions.body.data[0].subject, 'english');
  assert.equal(wrongQuestions.body.data[0].nextReviewOn, '2026-12-01');
});

test('a single word falls back to a fill-in question instead of failing', async () => {
  await importWords('apple,苹果');

  const bank = await request(app)
    .get(`/api/children/${childId}/quiz/questions`)
    .set(auth())
    .expect(200);
  assert.equal(bank.body.data.length, 1);
  assert.equal(bank.body.data[0].type, 'fill');
  assert.equal(bank.body.data[0].answer, 'apple');

  const daily = await request(app)
    .get(`/api/children/${childId}/quiz`)
    .query({ date: MONDAY })
    .set(auth())
    .expect(200);
  const question = daily.body.data.questions[0];
  const attempt = await request(app)
    .post(`/api/children/${childId}/quiz/attempts`)
    .set(auth())
    .send({
      questionId: question.id,
      date: MONDAY,
      answer: 'apple',
      clientUuid: 'word-quiz-attempt-0002'
    })
    .expect(200);
  assert.equal(attempt.body.data.isCorrect, true);
});

test('mastering a word switches its question off and editing the meaning refreshes it', async () => {
  await importWords('apple,苹果\nbanana,香蕉\ncherry,樱桃');
  const words = await request(app)
    .get(`/api/children/${childId}/english/words`)
    .set(auth())
    .expect(200);
  const apple = words.body.data.find((word) => word.word === 'apple');

  await request(app)
    .patch(`/api/children/${childId}/english/words/${apple.id}`)
    .set(auth())
    .send({ meaning: '苹果（水果）', version: apple.version })
    .expect(200);

  let bank = await request(app)
    .get(`/api/children/${childId}/quiz/questions`)
    .set(auth())
    .expect(200);
  const refreshed = bank.body.data.find((question) => question.englishWordId === apple.id);
  assert.equal(refreshed.answer, '苹果（水果）');
  assert.match(refreshed.stem, /apple/);

  await request(app)
    .patch(`/api/children/${childId}/english/words/${apple.id}`)
    .set(auth())
    .send({ status: 'mastered', version: refreshed.version ? apple.version + 1 : apple.version })
    .expect(200);

  bank = await request(app)
    .get(`/api/children/${childId}/quiz/questions`)
    .set(auth())
    .expect(200);
  assert.equal(
    bank.body.data.some((question) => question.englishWordId === apple.id),
    false,
    'mastered words leave the active quiz bank'
  );
});

test('generated week tasks pin the exact words for each day', async () => {
  await importWords('apple,苹果\nbanana,香蕉\ncherry,樱桃\ndog,狗\negg,鸡蛋\nfish,鱼\ngrape,葡萄\nhat,帽子');

  const generated = await request(app)
    .post(`/api/children/${childId}/english/week-tasks`)
    .set(auth())
    .send({ startDate: MONDAY })
    .expect(200);

  assert.equal(generated.body.data.created.length, 7);
  const firstDay = generated.body.data.created[0];
  assert.deepEqual(firstDay.words.new.map((word) => word.word), ['apple', 'banana', 'cherry']);
  const secondDay = generated.body.data.created[1];
  assert.deepEqual(secondDay.words.new.map((word) => word.word), ['dog', 'egg', 'fish']);
  assert.deepEqual(secondDay.words.review, [], 'no review words yet');

  const workspace = await request(app)
    .get(`/api/children/${childId}/workspace`)
    .query({ date: MONDAY })
    .set(auth())
    .expect(200);
  const weekly = workspace.body.data.tasks.find((task) => task.subject === 'weekly_plan');
  assert.match(weekly.note, /单词：新 apple\/banana\/cherry/);
});

test('review words are attached once some words are already learning', async () => {
  await importWords('apple,苹果\nbanana,香蕉\ncherry,樱桃\ndog,狗');
  const words = await request(app)
    .get(`/api/children/${childId}/english/words`)
    .set(auth())
    .expect(200);
  const apple = words.body.data.find((word) => word.word === 'apple');
  await request(app)
    .patch(`/api/children/${childId}/english/words/${apple.id}`)
    .set(auth())
    .send({ status: 'learning', version: apple.version })
    .expect(200);

  const generated = await request(app)
    .post(`/api/children/${childId}/english/week-tasks`)
    .set(auth())
    .send({ startDate: MONDAY })
    .expect(200);
  const firstDay = generated.body.data.created[0];
  assert.deepEqual(firstDay.words.review.map((word) => word.word), ['apple']);
  assert.ok(!firstDay.words.new.some((word) => word.word === 'apple'), 'a word is not both new and review');
});

test('backups keep the word to question link', async () => {
  await importWords('apple,苹果\nbanana,香蕉\ncherry,樱桃');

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
    password: 'a-secure-password-4',
    childName: '弟弟'
  });
  const siblingLogin = await request(app)
    .post('/api/auth/login')
    .send({ username: 'sibling', password: 'a-secure-password-4' })
    .expect(200);
  const siblingAuth = { Authorization: `Bearer ${siblingLogin.body.data.token}` };

  const imported = await request(app)
    .post(`/api/children/${sibling.childId}/import`)
    .set(siblingAuth)
    .attach('file', archive.body, { filename: 'backup.zip', contentType: 'application/zip' })
    .expect(200);
  assert.equal(imported.body.data.englishWords, 3);
  assert.equal(imported.body.data.quizQuestions, 3);

  const bank = await request(app)
    .get(`/api/children/${sibling.childId}/quiz/questions`)
    .set(siblingAuth)
    .expect(200);
  assert.equal(bank.body.data.length, 3);
  assert.ok(bank.body.data.every((question) => question.source === 'word'));
  assert.ok(bank.body.data.every((question) => question.englishWordId !== null));
});

test('import accepts full-width commas and reports unusable lines', async () => {
  const result = await request(app)
    .post(`/api/children/${childId}/english/words/import`)
    .set(auth())
    .send({
      scope: 'extra',
      text: [
        'bone，骨头，The girl is so thin that you could see her bones.，这个女孩瘦得可怜，都能看见她的骨头',
        'patient，病人，He is a patient of Dr Stephens.，他是斯蒂芬斯医生的病人。',
        'cherry\t樱桃',
        'bones.这个女孩瘦得可怜，都能看见她的骨头'
      ].join('\n')
    })
    .expect(200);

  assert.equal(result.body.data.created, 3);
  assert.equal(result.body.data.invalid, 1);
  assert.equal(result.body.data.invalidLines[0].line, 4);

  const words = await request(app)
    .get(`/api/children/${childId}/english/words`)
    .set(auth())
    .expect(200);
  const bone = words.body.data.find((word) => word.word === 'bone');
  assert.equal(bone.meaning, '骨头');
  assert.equal(bone.example, 'The girl is so thin that you could see her bones.');
  assert.equal(bone.exampleTranslation, '这个女孩瘦得可怜，都能看见她的骨头');
  assert.ok(words.body.data.every((word) => /^[A-Za-z]/.test(word.word)));
});

test('words can be edited and deleted from the maintenance page API', async () => {
  await importWords('apple,苹果\nbanana,香蕉');
  const words = await request(app)
    .get(`/api/children/${childId}/english/words`)
    .set(auth())
    .expect(200);
  const apple = words.body.data.find((word) => word.word === 'apple');

  const edited = await request(app)
    .patch(`/api/children/${childId}/english/words/${apple.id}`)
    .set(auth())
    .send({
      word: 'apple',
      meaning: '苹果',
      example: 'I eat an apple every day.',
      exampleTranslation: '我每天吃一个苹果。',
      scope: 'school',
      status: 'learning',
      version: apple.version
    })
    .expect(200);
  assert.equal(edited.body.data.scope, 'school');
  assert.equal(edited.body.data.status, 'learning');
  assert.equal(edited.body.data.exampleTranslation, '我每天吃一个苹果。');

  const stale = await request(app)
    .patch(`/api/children/${childId}/english/words/${apple.id}`)
    .set(auth())
    .send({ meaning: '苹果（水果）', version: apple.version })
    .expect(409);
  assert.equal(stale.body.code, 'VERSION_CONFLICT');
  assert.equal(stale.body.data.word.meaning, '苹果');

  const question = await request(app)
    .get(`/api/children/${childId}/quiz/questions`)
    .set(auth())
    .expect(200);
  assert.ok(question.body.data.every((item) => item.answer !== 'I eat an apple every day.'));

  await request(app)
    .delete(`/api/children/${childId}/english/words/${apple.id}`)
    .set(auth())
    .expect(200);

  const remaining = await request(app)
    .get(`/api/children/${childId}/quiz/questions`)
    .set(auth())
    .expect(200);
  assert.equal(remaining.body.data.length, 1);
  assert.ok(remaining.body.data.every((item) => item.englishWordId !== apple.id));
});
