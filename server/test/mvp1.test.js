import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import request from 'supertest';
import { createAccount } from '../src/auth/account-service.js';
import { createApp } from '../src/app.js';
import { openDatabase, runMigrations } from '../src/database/database.js';

const MONDAY = '2026-11-30';
const SATURDAY = '2026-12-05';

let database;
let app;
let uploadsPath;
let token;
let childId;
let temporaryRoot;

beforeEach(async () => {
  temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'tiantian-mvp1-'));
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

async function loadWorkspace(date = MONDAY, asToken = token) {
  const response = await request(app)
    .get(`/api/children/${childId}/workspace`)
    .query({ date })
    .set('Authorization', `Bearer ${asToken}`)
    .expect(200);
  return response.body.data;
}

function findTask(workspace, predicate) {
  return workspace.tasks.find(predicate);
}

test('workspace generates the seeded tasks once per day and hides weekend essay on weekdays', async () => {
  const monday = await loadWorkspace(MONDAY);
  const saturday = await loadWorkspace(SATURDAY);

  assert.equal(monday.date, MONDAY);
  assert.equal(monday.tasks.filter((task) => task.category === 'school').length, 4);
  assert.equal(monday.tasks.filter((task) => task.category === 'english').length, 3);
  assert.equal(findTask(monday, (task) => task.subject === 'essay'), undefined);
  assert.ok(findTask(saturday, (task) => task.subject === 'essay'), '作文 should appear on weekends');

  const again = await loadWorkspace(MONDAY);
  assert.equal(again.tasks.length, monday.tasks.length, 'workspace reload must not duplicate tasks');
  assert.equal(
    database.prepare('SELECT COUNT(*) AS count FROM daily_tasks WHERE task_date = ?').get(MONDAY).count,
    monday.tasks.length
  );
});

test('checking an English task awards one star and repeats are idempotent', async () => {
  const workspace = await loadWorkspace(MONDAY);
  const task = findTask(workspace, (candidate) => candidate.subject === 'morning_reading');
  assert.equal(task.stars, 1);

  const first = await request(app)
    .post(`/api/children/${childId}/tasks/${task.id}/check`)
    .set(auth())
    .send({ clientUuid: 'check-morning-0001' })
    .expect(200);

  assert.equal(first.body.data.status, 'done');
  assert.equal(first.body.data.starsAwarded, 1);

  await request(app)
    .post(`/api/children/${childId}/tasks/${task.id}/check`)
    .set(auth())
    .send({ clientUuid: 'check-morning-0001' })
    .expect(200);
  await request(app)
    .post(`/api/children/${childId}/tasks/${task.id}/check`)
    .set(auth())
    .send({ clientUuid: 'check-morning-0002' })
    .expect(200);

  const stars = await request(app)
    .get(`/api/children/${childId}/stars`)
    .set(auth())
    .expect(200);
  assert.equal(stars.body.data.balance, 1);
  assert.equal(stars.body.data.entries.length, 1);
});

test('checking a family homework task awards one star', async () => {
  const workspace = await loadWorkspace(MONDAY);
  const familyTasks = workspace.tasks.filter((task) => task.category === 'family');
  assert.ok(familyTasks.length > 0);
  assert.ok(familyTasks.every((task) => task.stars === 1));

  const response = await request(app)
    .post(`/api/children/${childId}/tasks/${familyTasks[0].id}/check`)
    .set(auth())
    .send({ clientUuid: 'check-family-homework-1' })
    .expect(200);
  assert.equal(response.body.data.starsAwarded, 1);

  const stars = await request(app)
    .get(`/api/children/${childId}/stars`)
    .set(auth())
    .expect(200);
  assert.equal(stars.body.data.balance, 1);
});

test('family homework star migration awards historical completed tasks', async () => {
  const workspace = await loadWorkspace(MONDAY);
  const [familyTask, completedFamilyTask] = workspace.tasks.filter((task) => task.category === 'family');
  database.prepare("UPDATE task_templates SET default_stars = 0 WHERE child_id = ? AND category = 'family'")
    .run(childId);
  database.prepare("UPDATE daily_tasks SET stars = 0 WHERE child_id = ? AND category = 'family'")
    .run(childId);
  database.prepare(`
    UPDATE daily_tasks
    SET status = 'done', finished_at = ?, stars_awarded = 0
    WHERE id = ?
  `).run('2026-11-30T12:00:00.000Z', completedFamilyTask.id);
  database.prepare(`
    INSERT INTO checkins
      (child_id, daily_task_id, action, stars_delta, client_uuid, created_at)
    VALUES (?, ?, 'check', 0, ?, ?)
  `).run(childId, completedFamilyTask.id, 'historical-family-check', '2026-11-30T12:00:00.000Z');

  database.prepare('DELETE FROM schema_migrations WHERE version = ?')
    .run('010-family-homework-stars.sql');
  runMigrations(database);

  const template = database.prepare(
    "SELECT MIN(default_stars) AS min_stars FROM task_templates WHERE child_id = ? AND category = 'family'"
  ).get(childId);
  assert.equal(template.min_stars, 1);
  assert.equal(database.prepare('SELECT stars FROM daily_tasks WHERE id = ?').get(familyTask.id).stars, 1);
  const awardedTask = database.prepare(
    'SELECT stars, stars_awarded, stars_ledger_id FROM daily_tasks WHERE id = ?'
  ).get(completedFamilyTask.id);
  assert.equal(awardedTask.stars, 1);
  assert.equal(awardedTask.stars_awarded, 1);
  assert.ok(awardedTask.stars_ledger_id);

  const historicalCheckin = database.prepare(
    'SELECT stars_delta FROM checkins WHERE daily_task_id = ? AND action = ?'
  ).get(completedFamilyTask.id, 'check');
  assert.equal(historicalCheckin.stars_delta, 1);
  const historicalLedger = database.prepare(
    'SELECT delta, entry_date FROM star_ledger WHERE id = ?'
  ).get(awardedTask.stars_ledger_id);
  assert.equal(historicalLedger.delta, 1);
  assert.equal(historicalLedger.entry_date, MONDAY);

  await request(app)
    .post(`/api/children/${childId}/tasks/${completedFamilyTask.id}/uncheck`)
    .set(auth())
    .send({ clientUuid: 'undo-migrated-family-check' })
    .expect(200);
  assert.equal(
    database.prepare('SELECT SUM(delta) AS total FROM star_ledger WHERE child_id = ? AND source_id = ?')
      .get(childId, completedFamilyTask.id).total,
    0,
    'the migrated star can be reversed through the normal ledger flow'
  );
});

test('unchecking reverses the star with an append-only ledger entry', async () => {
  const workspace = await loadWorkspace(MONDAY);
  const task = findTask(workspace, (candidate) => candidate.subject === 'morning_reading');

  await request(app)
    .post(`/api/children/${childId}/tasks/${task.id}/check`)
    .set(auth())
    .send({ clientUuid: 'check-morning-0001' })
    .expect(200);

  const uncheck = await request(app)
    .post(`/api/children/${childId}/tasks/${task.id}/uncheck`)
    .set(auth())
    .send({ clientUuid: 'uncheck-morning-0001' })
    .expect(200);
  assert.equal(uncheck.body.data.status, 'pending');
  assert.equal(uncheck.body.data.starsAwarded, 0);

  const stars = await request(app)
    .get(`/api/children/${childId}/stars`)
    .set(auth())
    .expect(200);
  assert.equal(stars.body.data.balance, 0);
  assert.equal(stars.body.data.entries.length, 2);

  const reversal = stars.body.data.entries.find((entry) => entry.delta < 0);
  assert.equal(reversal.delta, -1);
  assert.ok(reversal.reversalOf, 'reversal entry should reference the original award');
  assert.equal(
    database.prepare('SELECT SUM(delta) AS total FROM star_ledger WHERE child_id = ?').get(childId).total,
    0
  );
});

test('task updates honour optimistic versioning and report the server copy', async () => {
  const workspace = await loadWorkspace(MONDAY);
  const task = workspace.tasks[0];

  const updated = await request(app)
    .patch(`/api/children/${childId}/tasks/${task.id}`)
    .set(auth())
    .send({ note: '认真完成', version: task.version })
    .expect(200);
  assert.equal(updated.body.data.note, '认真完成');
  assert.equal(updated.body.data.version, task.version + 1);

  const conflict = await request(app)
    .patch(`/api/children/${childId}/tasks/${task.id}`)
    .set(auth())
    .send({ note: '旧设备写入', version: task.version })
    .expect(409);
  assert.equal(conflict.body.code, 'VERSION_CONFLICT');
  assert.equal(conflict.body.data.task.note, '认真完成');
});

test('timing a task from start to check records the elapsed duration', async () => {
  const workspace = await loadWorkspace(MONDAY);
  const task = findTask(workspace, (candidate) => candidate.category === 'school');
  const startedAt = new Date(Date.now() - 90_000).toISOString();

  await request(app)
    .patch(`/api/children/${childId}/tasks/${task.id}`)
    .set(auth())
    .send({ startedAt })
    .expect(200);

  const checked = await request(app)
    .post(`/api/children/${childId}/tasks/${task.id}/check`)
    .set(auth())
    .send({ clientUuid: 'check-school-0001' })
    .expect(200);

  assert.ok(checked.body.data.durationSeconds >= 85);
  assert.ok(checked.body.data.durationSeconds <= 120);
  assert.ok(checked.body.data.finishedAt);
});

test('manual extra tasks can be created, edited, and deleted', async () => {
  const created = await request(app)
    .post(`/api/children/${childId}/tasks`)
    .set(auth())
    .send({
      date: MONDAY,
      title: '钢琴练习',
      stars: 2,
      plannedMinutes: 20,
      clientUuid: 'extra-piano-0001'
    })
    .expect(201);

  const task = created.body.data;
  assert.equal(task.category, 'extra');
  assert.equal(task.stars, 2);

  const duplicate = await request(app)
    .post(`/api/children/${childId}/tasks`)
    .set(auth())
    .send({ date: MONDAY, title: '钢琴练习', stars: 2, clientUuid: 'extra-piano-0001' })
    .expect(200);
  assert.equal(duplicate.body.data.id, task.id);

  const renamed = await request(app)
    .patch(`/api/children/${childId}/tasks/${task.id}`)
    .set(auth())
    .send({ title: '钢琴 30 分钟', stars: 3, version: task.version })
    .expect(200);
  assert.equal(renamed.body.data.title, '钢琴 30 分钟');
  assert.equal(renamed.body.data.stars, 3);

  await request(app)
    .delete(`/api/children/${childId}/tasks/${task.id}`)
    .set(auth())
    .expect(200);
});

test('another account cannot reach a child it is not linked to', async () => {
  createAccount(database, {
    username: 'other',
    password: 'a-secure-password-2',
    childName: '弟弟'
  });
  const login = await request(app)
    .post('/api/auth/login')
    .send({ username: 'other', password: 'a-secure-password-2' })
    .expect(200);

  await request(app)
    .get(`/api/children/${childId}/workspace`)
    .query({ date: MONDAY })
    .set('Authorization', `Bearer ${login.body.data.token}`)
    .expect(403);
});

test('a second device sees the first device save after refresh', async () => {
  const workspace = await loadWorkspace(MONDAY);
  const task = findTask(workspace, (candidate) => candidate.subject === 'morning_reading');

  const secondLogin = await request(app)
    .post('/api/auth/login')
    .send({ username: 'kid', password: 'a-secure-password-1' })
    .expect(200);
  const secondToken = secondLogin.body.data.token;

  await request(app)
    .post(`/api/children/${childId}/tasks/${task.id}/check`)
    .set(auth())
    .send({ clientUuid: 'check-multidevice-1' })
    .expect(200);
  await request(app)
    .put(`/api/children/${childId}/journals/${MONDAY}`)
    .set(auth())
    .send({ content: '设备 A 写的', clientUuid: 'journal-multidevice-1' })
    .expect(200);

  const refreshed = await loadWorkspace(MONDAY, secondToken);
  assert.equal(
    refreshed.tasks.find((candidate) => candidate.id === task.id).status,
    'done',
    'device B must observe device A checkin'
  );

  const journals = await request(app)
    .get(`/api/children/${childId}/journals`)
    .query({ from: MONDAY, to: MONDAY })
    .set('Authorization', `Bearer ${secondToken}`)
    .expect(200);
  assert.equal(journals.body.data.entries[0].content, '设备 A 写的');
});

test('statistics aggregate school time, completion rates, and star trend', async () => {
  const workspace = await loadWorkspace(MONDAY);
  const school = findTask(workspace, (task) => task.category === 'school');
  const family = findTask(workspace, (task) => task.category === 'family');

  await request(app)
    .post(`/api/children/${childId}/tasks/${school.id}/check`)
    .set(auth())
    .send({ clientUuid: 'check-stats-school', durationSeconds: 600 })
    .expect(200);
  await request(app)
    .post(`/api/children/${childId}/tasks/${family.id}/check`)
    .set(auth())
    .send({ clientUuid: 'check-stats-family', durationSeconds: 300 })
    .expect(200);

  const stats = await request(app)
    .get(`/api/children/${childId}/stats`)
    .query({ from: MONDAY, to: MONDAY })
    .set(auth())
    .expect(200);

  const data = stats.body.data;
  assert.equal(data.schoolDaily.length, 1);
  assert.equal(data.schoolDaily[0].totalSeconds, 600);
  assert.equal(data.familyDaily[0].done, 1);
  assert.ok(data.familyDaily[0].rate > 0);
  assert.equal(data.totals.schoolSeconds, 600);
  assert.equal(data.starDaily.length, 1);
});

test('attachments upload, list, download, and delete within a child', async () => {
  const workspace = await loadWorkspace(MONDAY);
  const task = workspace.tasks[0];

  const uploaded = await request(app)
    .post(`/api/children/${childId}/attachments`)
    .set(auth())
    .field('ownerType', 'daily_task')
    .field('ownerId', String(task.id))
    .field('clientUuid', 'attach-test-0001')
    .attach('file', Buffer.from('作业照片占位'), {
      filename: '作业.txt',
      contentType: 'text/plain'
    })
    .expect(201);

  const attachment = uploaded.body.data;
  assert.equal(attachment.ownerId, task.id);
  assert.equal(attachment.originalName, '作业.txt');

  const listed = await request(app)
    .get(`/api/children/${childId}/attachments`)
    .query({ ownerType: 'daily_task', ownerId: task.id })
    .set(auth())
    .expect(200);
  assert.equal(listed.body.data.length, 1);

  const download = await request(app)
    .get(`/api/children/${childId}/attachments/${attachment.id}/file`)
    .set(auth())
    .expect(200);
  assert.equal(download.text, '作业照片占位');

  await request(app)
    .delete(`/api/children/${childId}/attachments/${attachment.id}`)
    .set(auth())
    .expect(200);

  const afterDelete = await request(app)
    .get(`/api/children/${childId}/attachments`)
    .query({ ownerType: 'daily_task', ownerId: task.id })
    .set(auth())
    .expect(200);
  assert.equal(afterDelete.body.data.length, 0);
});

test('rejects unsupported attachment types', async () => {
  const workspace = await loadWorkspace(MONDAY);
  const task = workspace.tasks[0];

  const response = await request(app)
    .post(`/api/children/${childId}/attachments`)
    .set(auth())
    .field('ownerType', 'daily_task')
    .field('ownerId', String(task.id))
    .field('clientUuid', 'attach-bad-0001')
    .attach('file', Buffer.from('MZ'), {
      filename: 'virus.exe',
      contentType: 'application/x-msdownload'
    })
    .expect(400);

  assert.match(response.body.message, /仅支持/);
});

test('growth journals upsert once per date with version tracking', async () => {
  const created = await request(app)
    .put(`/api/children/${childId}/journals/${MONDAY}`)
    .set(auth())
    .send({ content: '今天主动帮妈妈做家务', clientUuid: 'journal-0001' })
    .expect(200);
  assert.equal(created.body.data.version, 1);

  const updated = await request(app)
    .put(`/api/children/${childId}/journals/${MONDAY}`)
    .set(auth())
    .send({ content: '今天主动帮妈妈做家务，还练了字', clientUuid: 'journal-0001', version: 1 })
    .expect(200);
  assert.equal(updated.body.data.version, 2);

  const conflict = await request(app)
    .put(`/api/children/${childId}/journals/${MONDAY}`)
    .set(auth())
    .send({ content: '旧版本写入', clientUuid: 'journal-0001', version: 1 })
    .expect(409);
  assert.equal(conflict.body.code, 'VERSION_CONFLICT');

  const listed = await request(app)
    .get(`/api/children/${childId}/journals`)
    .query({ from: MONDAY, to: MONDAY })
    .set(auth())
    .expect(200);
  assert.equal(listed.body.data.entries.length, 1);
  assert.match(listed.body.data.entries[0].content, /练了字/);
});

test('basketball records support create, update, and delete', async () => {
  const created = await request(app)
    .post(`/api/children/${childId}/sports`)
    .set(auth())
    .send({
      date: MONDAY,
      durationSeconds: 3600,
      goals: 3,
      coachNote: '要学会及时传球',
      selfNote: '运球时眼睛看队友',
      clientUuid: 'sport-0001'
    })
    .expect(201);

  const record = created.body.data;
  assert.equal(record.goals, 3);

  const updated = await request(app)
    .patch(`/api/children/${childId}/sports/${record.id}`)
    .set(auth())
    .send({ goals: 5, version: record.version })
    .expect(200);
  assert.equal(updated.body.data.goals, 5);

  const stale = await request(app)
    .patch(`/api/children/${childId}/sports/${record.id}`)
    .set(auth())
    .send({ goals: 1, version: record.version })
    .expect(409);
  assert.equal(stale.body.code, 'VERSION_CONFLICT');

  await request(app)
    .delete(`/api/children/${childId}/sports/${record.id}`)
    .set(auth())
    .expect(200);
});

test('export produces a ZIP that restores into another child without duplicates', async () => {
  const workspace = await loadWorkspace(MONDAY);
  const task = findTask(workspace, (candidate) => candidate.subject === 'morning_reading');
  await request(app)
    .post(`/api/children/${childId}/tasks/${task.id}/check`)
    .set(auth())
    .send({ clientUuid: 'check-export-0001' })
    .expect(200);
  await request(app)
    .put(`/api/children/${childId}/journals/${MONDAY}`)
    .set(auth())
    .send({ content: '导出测试心得', clientUuid: 'journal-export-0001' })
    .expect(200);
  await request(app)
    .post(`/api/children/${childId}/sports`)
    .set(auth())
    .send({
      date: MONDAY,
      durationSeconds: 1800,
      goals: 2,
      coachNote: '保持',
      selfNote: '继续',
      clientUuid: 'sport-export-0001'
    })
    .expect(201);

  const archive = await request(app)
    .get(`/api/children/${childId}/export`)
    .query({ from: MONDAY, to: MONDAY })
    .set(auth())
    .buffer(true)
    .parse(binaryParser)
    .expect(200);
  assert.match(archive.headers['content-type'], /application\/zip/);
  assert.ok(archive.body.length > 0);

  const second = createAccount(database, {
    username: 'sibling',
    password: 'a-secure-password-3',
    childName: '弟弟'
  });
  const login = await request(app)
    .post('/api/auth/login')
    .send({ username: 'sibling', password: 'a-secure-password-3' })
    .expect(200);
  const siblingToken = login.body.data.token;

  const imported = await request(app)
    .post(`/api/children/${second.childId}/import`)
    .set('Authorization', `Bearer ${siblingToken}`)
    .attach('file', archive.body, { filename: 'export.zip', contentType: 'application/zip' })
    .expect(200);

  assert.ok(imported.body.data.tasks > 0);
  assert.equal(imported.body.data.journals, 1);
  assert.equal(imported.body.data.sports, 1);
  assert.equal(imported.body.data.stars, 1);

  const restored = await request(app)
    .get(`/api/children/${second.childId}/workspace`)
    .query({ date: MONDAY })
    .set('Authorization', `Bearer ${siblingToken}`)
    .expect(200);
  const restoredTask = restored.body.data.tasks.find(
    (candidate) => candidate.clientUuid === task.clientUuid
  );
  assert.equal(restoredTask.status, 'done');
  assert.equal(restored.body.data.starBalance, 1);

  const reimported = await request(app)
    .post(`/api/children/${second.childId}/import`)
    .set('Authorization', `Bearer ${siblingToken}`)
    .attach('file', archive.body, { filename: 'export.zip', contentType: 'application/zip' })
    .expect(200);
  assert.equal(reimported.body.data.tasks, 0);
  assert.equal(reimported.body.data.stars, 0);
});

function binaryParser(response, callback) {
  const chunks = [];
  response.on('data', (chunk) => chunks.push(chunk));
  response.on('end', () => callback(null, Buffer.concat(chunks)));
}
