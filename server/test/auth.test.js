import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import request from 'supertest';
import { createAccount } from '../src/auth/account-service.js';
import { hashSessionToken } from '../src/auth/credentials.js';
import { createApp } from '../src/app.js';
import { openDatabase, runMigrations } from '../src/database/database.js';

let database;
let app;

beforeEach(() => {
  database = openDatabase(':memory:');
  app = createApp(database);
});

afterEach(() => {
  database.close();
});

test('login returns only children assigned to the authenticated user', async () => {
  const first = createAccount(database, {
    username: 'brother',
    password: 'a-secure-password-1',
    childName: '哥哥'
  });
  createAccount(database, {
    username: 'sister',
    password: 'a-secure-password-2',
    childName: '弟弟'
  });

  const login = await request(app)
    .post('/api/auth/login')
    .send({ username: 'brother', password: 'a-secure-password-1' })
    .expect(200);

  assert.deepEqual(login.body.data.children, [{ id: first.childId, name: '哥哥' }]);

  const children = await request(app)
    .get('/api/children')
    .set('Authorization', `Bearer ${login.body.data.token}`)
    .expect(200);

  assert.deepEqual(children.body.data, [{ id: first.childId, name: '哥哥' }]);
});

test('invalid credentials do not create a session', async () => {
  createAccount(database, {
    username: 'student',
    password: 'a-secure-password-1',
    childName: '天天'
  });

  await request(app)
    .post('/api/auth/login')
    .send({ username: 'student', password: 'incorrect-password' })
    .expect(401);

  assert.equal(database.prepare('SELECT count(*) AS count FROM sessions').get().count, 0);
});

test('protected routes reject absent and expired sessions', async () => {
  await request(app).get('/api/children').expect(401);
});

test('expired sessions cannot access protected routes', async () => {
  createAccount(database, {
    username: 'student',
    password: 'a-secure-password-1',
    childName: '天天'
  });
  const login = await request(app)
    .post('/api/auth/login')
    .send({ username: 'student', password: 'a-secure-password-1' })
    .expect(200);
  const tokenHash = hashSessionToken(login.body.data.token);
  database.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?')
    .run('2000-01-01T00:00:00.000Z', tokenHash);

  await request(app)
    .get('/api/auth/me')
    .set('Authorization', `Bearer ${login.body.data.token}`)
    .expect(401);
});

test('database migrations can be safely checked more than once', () => {
  const before = database.prepare('SELECT count(*) AS count FROM schema_migrations').get().count;
  assert.ok(before >= 2, 'initial schema and MVP1 migrations should both be applied');
  runMigrations(database);
  const after = database.prepare('SELECT count(*) AS count FROM schema_migrations').get().count;
  assert.equal(after, before);
});

test('account creation rejects weak passwords', () => {
  assert.throws(
    () => createAccount(database, {
      username: 'student',
      password: 'short',
      childName: '天天'
    }),
    /密码长度/
  );
});
