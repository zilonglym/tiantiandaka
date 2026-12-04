import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import request from 'supertest';
import { createAccount } from '../src/auth/account-service.js';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/database/database.js';

const DATE = '2026-11-30';

let database;
let app;
let admin;
let adminToken;

beforeEach(async () => {
  database = openDatabase(':memory:');
  app = createApp(database);
  admin = createAccount(database, {
    username: 'admin',
    password: 'a-secure-password-1',
    childName: '天天'
  });
  database.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(admin.id);
  const login = await request(app)
    .post('/api/auth/login')
    .send({ username: 'admin', password: 'a-secure-password-1' })
    .expect(200);
  adminToken = login.body.data.token;
});

afterEach(() => {
  database.close();
});

function auth(token = adminToken) {
  return { Authorization: `Bearer ${token}` };
}

test('administrator-issued invitation registers one authorized non-admin family member', async () => {
  const invitation = await request(app)
    .post('/api/admin/invitations')
    .set(auth())
    .send({ childId: admin.childId })
    .expect(201);
  assert.ok(invitation.body.data.inviteCode);

  const registration = await request(app)
    .post('/api/auth/register')
    .send({
      username: 'family-member',
      password: 'a-secure-password-2',
      inviteCode: invitation.body.data.inviteCode
    })
    .expect(201);
  assert.equal(registration.body.data.user.isAdmin, false);
  assert.deepEqual(registration.body.data.children, [{ id: admin.childId, name: '天天' }]);

  await request(app)
    .post('/api/auth/register')
    .send({
      username: 'another-member',
      password: 'a-secure-password-3',
      inviteCode: invitation.body.data.inviteCode
    })
    .expect(400);

  await request(app)
    .get('/api/admin/overview')
    .set(auth(registration.body.data.token))
    .expect(403);
});

test('administrators manage household members, child access, and password reset', async () => {
  const invitation = await request(app)
    .post('/api/admin/invitations')
    .set(auth())
    .send({ childId: admin.childId })
    .expect(201);
  const registration = await request(app)
    .post('/api/auth/register')
    .send({
      username: 'member',
      password: 'a-secure-password-2',
      inviteCode: invitation.body.data.inviteCode
    })
    .expect(201);
  const memberId = registration.body.data.user.id;

  const secondChild = await request(app)
    .post('/api/admin/children')
    .set(auth())
    .send({ name: '弟弟' })
    .expect(201);
  await request(app)
    .post(`/api/admin/users/${memberId}/children`)
    .set(auth())
    .send({ childId: secondChild.body.data.id })
    .expect(200);

  let overview = await request(app)
    .get('/api/admin/overview')
    .set(auth())
    .expect(200);
  const member = overview.body.data.users.find((user) => user.id === memberId);
  assert.deepEqual(member.children.map((child) => child.name), ['天天', '弟弟']);

  await request(app)
    .post(`/api/admin/users/${memberId}/password`)
    .set(auth())
    .send({ password: 'a-secure-password-4' })
    .expect(200);
  await request(app)
    .get('/api/auth/me')
    .set(auth(registration.body.data.token))
    .expect(401);
  await request(app)
    .post('/api/auth/login')
    .send({ username: 'member', password: 'a-secure-password-4' })
    .expect(200);

  await request(app)
    .delete(`/api/admin/users/${memberId}/children/${secondChild.body.data.id}`)
    .set(auth())
    .expect(200);
  overview = await request(app)
    .get('/api/admin/overview')
    .set(auth())
    .expect(200);
  assert.deepEqual(
    overview.body.data.users.find((user) => user.id === memberId).children.map((child) => child.name),
    ['天天']
  );
});

test('only admins can backfill completed school and family task durations', async () => {
  const member = createAccount(database, {
    username: 'parent',
    password: 'a-secure-password-2',
    childName: 'other'
  });
  database.prepare('INSERT INTO user_children (user_id, child_id, created_at) VALUES (?, ?, ?)')
    .run(member.id, admin.childId, new Date().toISOString());
  const memberLogin = await request(app)
    .post('/api/auth/login')
    .send({ username: 'parent', password: 'a-secure-password-2' })
    .expect(200);

  const workspace = await request(app)
    .get(`/api/children/${admin.childId}/workspace`)
    .query({ date: DATE })
    .set(auth())
    .expect(200);
  const schoolTask = workspace.body.data.tasks.find((task) => task.category === 'school');
  assert.ok(schoolTask);

  await request(app)
    .patch(`/api/children/${admin.childId}/tasks/${schoolTask.id}/duration`)
    .set(auth())
    .send({ durationSeconds: 1800 })
    .expect(400);

  await request(app)
    .post(`/api/children/${admin.childId}/tasks/${schoolTask.id}/check`)
    .set(auth())
    .send({ clientUuid: 'admin-test-task-check-1' })
    .expect(200);

  await request(app)
    .patch(`/api/children/${admin.childId}/tasks/${schoolTask.id}/duration`)
    .set(auth(memberLogin.body.data.token))
    .send({ durationSeconds: 1800 })
    .expect(403);

  const updated = await request(app)
    .patch(`/api/children/${admin.childId}/tasks/${schoolTask.id}/duration`)
    .set(auth())
    .send({ durationSeconds: 1800 })
    .expect(200);
  assert.equal(updated.body.data.durationSeconds, 1800);

  await request(app)
    .patch(`/api/children/${admin.childId}/tasks/${schoolTask.id}/duration`)
    .set(auth())
    .send({ durationSeconds: 86401 })
    .expect(400);
});
