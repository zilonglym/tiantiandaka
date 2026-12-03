import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { openDatabase } from '../src/database/database.js';

let database;
let frontendPath;
let app;

beforeEach(() => {
  database = openDatabase(':memory:');
  frontendPath = mkdtempSync(path.join(tmpdir(), 'tiantian-frontend-'));
  mkdirSync(path.join(frontendPath, 'assets'));
  writeFileSync(path.join(frontendPath, 'index.html'), '<!doctype html><title>工作台</title>');
  writeFileSync(path.join(frontendPath, 'assets', 'index-abc123.js'), `export const payload = ${JSON.stringify('x'.repeat(4096))};`);
  app = createApp(database, { frontendPath });
});

afterEach(() => {
  database.close();
  rmSync(frontendPath, { recursive: true, force: true });
});

test('hashed assets are gzipped and cached immutably', async () => {
  const response = await request(app)
    .get('/assets/index-abc123.js')
    .set('Accept-Encoding', 'gzip')
    .expect(200);

  assert.equal(response.headers['content-encoding'], 'gzip');
  assert.match(response.headers['cache-control'], /immutable/);
  assert.match(response.headers['cache-control'], /max-age=31536000/);
  assert.equal(response.headers.vary, 'Accept-Encoding');
});

test('index.html stays revalidatable so a new build is picked up', async () => {
  const response = await request(app)
    .get('/')
    .set('Accept-Encoding', 'gzip')
    .expect(200);

  assert.equal(response.headers.etag !== undefined, true);
  assert.match(response.headers['cache-control'], /max-age=0/);
  assert.doesNotMatch(response.headers['cache-control'], /immutable/);
});

test('tiny JSON responses skip gzip to avoid expansion', async () => {
  const response = await request(app)
    .get('/api/health')
    .set('Accept-Encoding', 'gzip')
    .expect(200);

  assert.equal(response.headers['content-encoding'], undefined);
  assert.deepEqual(response.body.data, { status: 'healthy' });
});

test('clients without gzip support still get plain responses', async () => {
  const response = await request(app)
    .get('/assets/index-abc123.js')
    .set('Accept-Encoding', 'identity')
    .expect(200);

  assert.equal(response.headers['content-encoding'], undefined);
});
