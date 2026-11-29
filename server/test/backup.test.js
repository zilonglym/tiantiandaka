import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, test } from 'node:test';
import { createAccount } from '../src/auth/account-service.js';
import { createBackup } from '../src/backup/backup-service.js';
import { openDatabase } from '../src/database/database.js';

const temporaryDirectories = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) =>
    rm(directory, { recursive: true, force: true })
  ));
});

test('backup contains a readable SQLite snapshot and the uploads directory', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tiantian-backup-'));
  temporaryDirectories.push(root);
  const database = openDatabase(path.join(root, 'live', 'app.sqlite'));
  const uploadsPath = path.join(root, 'uploads');
  const backupsPath = path.join(root, 'backups');
  await mkdir(uploadsPath, { recursive: true });
  await writeFile(path.join(uploadsPath, 'sample.txt'), 'attachment');
  createAccount(database, {
    username: 'student',
    password: 'a-secure-password-1',
    childName: '天天'
  });

  try {
    const snapshot = await createBackup({
      database,
      backupsPath,
      uploadsPath,
      retentionDays: 14
    });
    const copiedAttachment = await readFile(path.join(snapshot, 'uploads', 'sample.txt'), 'utf8');
    const snapshotDatabase = openDatabase(path.join(snapshot, 'app.sqlite'));
    try {
      assert.equal(copiedAttachment, 'attachment');
      assert.equal(snapshotDatabase.prepare('SELECT count(*) AS count FROM users').get().count, 1);
    } finally {
      snapshotDatabase.close();
    }
  } finally {
    database.close();
  }
});

test('file-backed SQLite enables WAL, busy timeout, normal sync, and foreign keys', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'tiantian-database-'));
  temporaryDirectories.push(root);
  const database = openDatabase(path.join(root, 'app.sqlite'));
  try {
    assert.equal(database.pragma('journal_mode', { simple: true }), 'wal');
    assert.equal(database.pragma('busy_timeout', { simple: true }), 5000);
    assert.equal(database.pragma('synchronous', { simple: true }), 1);
    assert.equal(database.pragma('foreign_keys', { simple: true }), 1);
  } finally {
    database.close();
  }
});
