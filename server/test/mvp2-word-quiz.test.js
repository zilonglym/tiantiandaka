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

test('word imports support pos in text and JSON formats and infer phrases', async () => {
  await request(app)
    .post(`/api/children/${childId}/english/words/import`)
    .set(auth())
    .send({
      format: 'lines',
      scope: 'extra',
      text: 'apple,苹果,名词,I eat an apple,我吃苹果\ngood morning,早上好'
    })
    .expect(200);

  await request(app)
    .post(`/api/children/${childId}/english/words/import`)
    .set(auth())
    .send({
      format: 'json',
      scope: 'extra',
      text: JSON.stringify([
        { word: 'run', pos: '动词', meaning: '跑', example: 'I run.', exampleTranslation: '我跑。' },
        { word: 'see you soon', meaning: '再见', pos: '词组' }
      ])
    })
    .expect(200);

  const words = await request(app)
    .get(`/api/children/${childId}/english/words`)
    .set(auth())
    .expect(200);
  const apple = words.body.data.find((word) => word.word === 'apple');
  const morning = words.body.data.find((word) => word.word === 'good morning');
  const run = words.body.data.find((word) => word.word === 'run');
  const phrase = words.body.data.find((word) => word.word === 'see you soon');

  assert.equal(apple.pos, '名词');
  assert.equal(morning.pos, '词组');
  assert.equal(run.pos, '动词');
  assert.equal(phrase.pos, '词组');

  await request(app)
    .patch(`/api/children/${childId}/english/words/${apple.id}`)
    .set(auth())
    .send({ pos: 'noun', version: apple.version })
    .expect(200);

  const updated = await request(app)
    .get(`/api/children/${childId}/english/words`)
    .set(auth())
    .expect(200);
  assert.equal(updated.body.data.find((word) => word.id === apple.id).pos, 'noun');
});

test('English word categories are seeded without sample words and supported by both imports', async () => {
  const categories = await request(app)
    .get(`/api/children/${childId}/english/categories`)
    .set(auth())
    .expect(200);
  assert.equal(categories.body.data.filter((category) => category.level === 1).length, 20);
  assert.equal(categories.body.data.filter((category) => category.level === 2).length, 63);
  assert.ok(categories.body.data.some((category) => category.code === 'C04-01'));
  assert.ok(categories.body.data.every((category) => !('exampleWord' in category)));
  const initialWords = await request(app)
    .get(`/api/children/${childId}/english/words`)
    .set(auth())
    .expect(200);
  assert.equal(initialWords.body.data.length, 0, 'Excel example words must not be seeded');

  await importWords('apple,苹果,名词,C01-01,I eat an apple,我吃一个苹果');
  await request(app)
    .post(`/api/children/${childId}/english/words/import`)
    .set(auth())
    .send({
      format: 'json',
      scope: 'extra',
      text: JSON.stringify([
        { word: 'banana', pos: '名词', categoryCode: 'C01-01', meaning: '香蕉' },
        { word: 'good morning', pos: '词组', category: 'C01-06', meaning: '早上好' }
      ])
    })
    .expect(200);

  const words = await request(app)
    .get(`/api/children/${childId}/english/words`)
    .set(auth())
    .expect(200);
  const apple = words.body.data.find((word) => word.word === 'apple');
  const banana = words.body.data.find((word) => word.word === 'banana');
  const phrase = words.body.data.find((word) => word.word === 'good morning');
  assert.equal(apple.categoryCode, 'C01-01');
  assert.equal(apple.categoryName, '水果 fruits');
  assert.equal(banana.categoryCode, 'C01-01');
  assert.equal(phrase.categoryCode, 'C01-06');

  await request(app)
    .patch(`/api/children/${childId}/english/words/${banana.id}`)
    .set(auth())
    .send({ categoryCode: 'C02-01', version: banana.version })
    .expect(200);

  const invalid = await request(app)
    .post(`/api/children/${childId}/english/words/import`)
    .set(auth())
    .send({
      format: 'json',
      scope: 'extra',
      text: JSON.stringify([{ word: 'pear', categoryCode: 'C99-99', meaning: '梨' }])
    })
    .expect(400);
  assert.equal(invalid.body.code, 'INVALID_WORD_CATEGORY');
});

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
  assert.ok(bank.body.data.some((question) => question.type === 'choice'));
  assert.ok(bank.body.data.some((question) => question.type === 'fill'));
  assert.ok(bank.body.data
    .filter((question) => question.type === 'choice')
    .every((question) => question.options.length === 4));
  assert.ok(bank.body.data
    .filter((question) => question.type === 'fill')
    .every((question) => question.stem.includes('首字母提示：')));

  const daily = await request(app)
    .get(`/api/children/${childId}/quiz`)
    .query({ date: MONDAY })
    .set(auth())
    .expect(200);
  assert.equal(daily.body.data.questions.length, 3, 'daily quiz size still wins');
  assert.ok(daily.body.data.questions.every((question) => question.source === 'word'));
  assert.ok(daily.body.data.questions.every((question) => question.answer === undefined));
});

test('word choices are shuffled, unique and only used with enough real distractors', async () => {
  await importWords('apple,苹果\nbanana,香蕉\ncherry,樱桃\ndog,狗');

  const bank = await request(app)
    .get(`/api/children/${childId}/quiz/questions`)
    .set(auth())
    .expect(200);

  for (const question of bank.body.data) {
    if (question.type === 'choice') {
      assert.equal(question.options.length, 4);
      assert.equal(new Set(question.options).size, 4, 'all options must be unique');
      assert.ok(question.options.includes(question.answer));
    } else {
      assert.equal(question.type, 'fill');
      assert.match(question.stem, /首字母提示：\w(?: _)*$/);
    }
  }

  const words = await request(app)
    .get(`/api/children/${childId}/english/words`)
    .set(auth())
    .expect(200);
  for (const word of words.body.data) {
    await request(app)
      .patch(`/api/children/${childId}/english/words/${word.id}`)
      .set(auth())
      .send({ meaning: '通用释义', version: word.version })
      .expect(200);
  }
  await importWords('cat,通用释义\nduck,通用释义\nfox,通用释义\nhare,通用释义');

  const fallbackBank = await request(app)
    .get(`/api/children/${childId}/quiz/questions`)
    .set(auth())
    .expect(200);
  const catWord = await request(app)
    .get(`/api/children/${childId}/english/words`)
    .set(auth())
    .expect(200);
  const cat = catWord.body.data.find((word) => word.word === 'cat');
  assert.ok(cat);
  const fallback = fallbackBank.body.data.find((question) => question.englishWordId === cat.id);
  assert.equal(fallback.type, 'fill', 'duplicate meanings must fall back to fill');

  await request(app)
    .patch(`/api/children/${childId}/english/words/${cat.id}`)
    .set(auth())
    .send({ meaning: '', version: cat.version })
    .expect(200);
});

test('word choice distractors use categories to vary meanings across semantic groups', async () => {
  await request(app)
    .post(`/api/children/${childId}/english/words/import`)
    .set(auth())
    .send({
      format: 'json',
      scope: 'extra',
      text: JSON.stringify([
        { word: 'shoulder', meaning: '肩膀', categoryCode: 'C04-01' },
        { word: 'bone', meaning: '骨头', categoryCode: 'C04-01' },
        { word: 'elbow', meaning: '肘部', categoryCode: 'C04-01' },
        { word: 'orange', meaning: '橙色', categoryCode: 'C11-01' },
        { word: 'school', meaning: '学校', categoryCode: 'C13-01' },
        { word: 'chair', meaning: '椅子', categoryCode: 'C05-01' }
      ])
    })
    .expect(200);

  const words = await request(app)
    .get(`/api/children/${childId}/english/words`)
    .set(auth())
    .expect(200);
  const bank = await request(app)
    .get(`/api/children/${childId}/quiz/questions`)
    .set(auth())
    .expect(200);
  const shoulder = words.body.data.find((word) => word.word === 'shoulder');
  const shoulderQuestion = bank.body.data.find((question) => question.englishWordId === shoulder.id);
  assert.equal(shoulderQuestion.type, 'choice');
  const distractorMeanings = shoulderQuestion.options.filter((option) => option !== shoulder.meaning);
  const distractorCategoryParents = new Set(distractorMeanings.map((meaning) => {
    const distractor = words.body.data.find((word) => word.meaning === meaning);
    return distractor.categoryCode.slice(0, 3);
  }));
  assert.ok(distractorCategoryParents.size >= 3, 'all three distractors should not come from body parts');
});

test('a completed daily quiz can be repeated in a new round without erasing prior answers', async () => {
  await importWords('apple,苹果\nbanana,香蕉\ncherry,樱桃\ndog,狗');

  const firstRound = await request(app)
    .get(`/api/children/${childId}/quiz`)
    .query({ date: MONDAY })
    .set(auth())
    .expect(200);
  assert.equal(firstRound.body.data.round.number, 1);
  assert.equal(firstRound.body.data.questions.length, 3);

  for (const question of firstRound.body.data.questions) {
    await request(app)
      .post(`/api/children/${childId}/quiz/attempts`)
      .set(auth())
      .send({
        questionId: question.id,
        roundId: firstRound.body.data.round.id,
        date: MONDAY,
        answer: question.options[0],
        clientUuid: `quiz-round-one-${question.id}`
      })
      .expect(200);
  }

  const retake = await request(app)
    .post(`/api/children/${childId}/quiz/rounds`)
    .set(auth())
    .send({ date: MONDAY })
    .expect(201);
  assert.equal(retake.body.data.number, 2);

  const secondRound = await request(app)
    .get(`/api/children/${childId}/quiz`)
    .query({ date: MONDAY })
    .set(auth())
    .expect(200);
  assert.equal(secondRound.body.data.round.id, retake.body.data.id);
  assert.equal(secondRound.body.data.summary.answered, 0);
  assert.equal(secondRound.body.data.answered.length, 3, 'prior attempts remain visible');
  assert.equal(secondRound.body.data.questions.length, 3);
  const repeatedQuestion = secondRound.body.data.questions.find((question) => (
    firstRound.body.data.questions.some((previous) => previous.id === question.id)
  ));
  assert.ok(repeatedQuestion, 'a question from an earlier round can be asked again');

  await request(app)
    .post(`/api/children/${childId}/quiz/attempts`)
    .set(auth())
    .send({
      questionId: repeatedQuestion.id,
      roundId: secondRound.body.data.round.id,
      date: MONDAY,
      answer: repeatedQuestion.options[0],
      clientUuid: 'quiz-round-two-0001'
    })
    .expect(200);

  const incompleteRetake = await request(app)
    .post(`/api/children/${childId}/quiz/rounds`)
    .set(auth())
    .send({ date: MONDAY })
    .expect(400);
  assert.equal(incompleteRetake.body.code, 'QUIZ_ROUND_INCOMPLETE');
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
  assert.match(bank.body.data[0].stem, /首字母提示：a _ _ _ _$/);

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

test('English fill questions reveal initials, accept remaining letters and schedule wrong answers', async () => {
  await importWords('banana,香蕉\napple,苹果\ncherry,樱桃');

  const daily = await request(app)
    .get(`/api/children/${childId}/quiz`)
    .query({ date: MONDAY })
    .set(auth())
    .expect(200);
  const fillQuestion = daily.body.data.questions.find((question) => question.type === 'fill');
  assert.ok(fillQuestion);
  assert.equal(fillQuestion.source, 'word');
  assert.equal(fillQuestion.answer, undefined, 'the answer must not be sent to the quiz client');
  assert.match(fillQuestion.stem, /首字母提示：a _ _ _ _$/);

  const wrongAttempt = await request(app)
    .post(`/api/children/${childId}/quiz/attempts`)
    .set(auth())
    .send({
      questionId: fillQuestion.id,
      roundId: daily.body.data.round.id,
      date: MONDAY,
      answer: 'aple',
      clientUuid: 'word-fill-wrong-0001'
    })
    .expect(200);
  assert.equal(wrongAttempt.body.data.isCorrect, false);

  const wrongQuestions = await request(app)
    .get(`/api/children/${childId}/wrong-questions`)
    .set(auth())
    .expect(200);
  const wrongQuestion = wrongQuestions.body.data.find((item) => item.question === fillQuestion.stem);
  assert.ok(wrongQuestion);
  assert.equal(wrongQuestion.subject, 'english');
  assert.equal(wrongQuestion.nextReviewOn, '2026-12-01');

  const dueReviews = await request(app)
    .get(`/api/children/${childId}/reviews`)
    .query({ date: '2026-12-01' })
    .set(auth())
    .expect(200);
  assert.ok(dueReviews.body.data.items.some((item) => (
    item.targetType === 'wrong_question' && item.targetId === wrongQuestion.id
  )));

  const nextDay = await request(app)
    .get(`/api/children/${childId}/quiz`)
    .query({ date: '2026-12-01' })
    .set(auth())
    .expect(200);
  const nextDayFill = nextDay.body.data.questions.find((question) => question.id === fillQuestion.id);
  assert.ok(nextDayFill);
  const correctAttempt = await request(app)
    .post(`/api/children/${childId}/quiz/attempts`)
    .set(auth())
    .send({
      questionId: nextDayFill.id,
      roundId: nextDay.body.data.round.id,
      date: '2026-12-01',
      answer: 'pple',
      clientUuid: 'word-fill-right-0001'
    })
    .expect(200);
  assert.equal(correctAttempt.body.data.isCorrect, true);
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
  await importWords('apple,苹果,名词,C01-01\nbanana,香蕉\ncherry,樱桃');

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

  const restoredWords = await request(app)
    .get(`/api/children/${sibling.childId}/english/words`)
    .set(siblingAuth)
    .expect(200);
  const restoredApple = restoredWords.body.data.find((word) => word.word === 'apple');
  assert.equal(restoredApple.pos, '名词');
  assert.equal(restoredApple.categoryCode, 'C01-01');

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
