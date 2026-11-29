import Database from 'better-sqlite3';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const migrationsDirectory = fileURLToPath(new URL('./migrations/', import.meta.url));

/**
 * Open SQLite with the durability and concurrency settings required by the app.
 * @param {string} databasePath SQLite file path.
 * @returns {import('better-sqlite3').Database}
 */
export function openDatabase(databasePath) {
  mkdirSync(path.dirname(databasePath), { recursive: true });

  const database = new Database(databasePath);
  database.pragma('journal_mode = WAL');
  database.pragma('busy_timeout = 5000');
  database.pragma('synchronous = NORMAL');
  database.pragma('foreign_keys = ON');
  runMigrations(database);

  return database;
}

/**
 * Apply pending SQL migrations in filename order, each in its own transaction.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @returns {void}
 */
export function runMigrations(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    )
  `);

  const applied = new Set(
    database.prepare('SELECT version FROM schema_migrations').all().map((row) => row.version)
  );
  const migrationFiles = readdirSync(migrationsDirectory)
    .filter((fileName) => fileName.endsWith('.sql'))
    .sort();

  for (const fileName of migrationFiles) {
    if (applied.has(fileName)) {
      continue;
    }

    const sql = readFileSync(path.join(migrationsDirectory, fileName), 'utf8');
    const applyMigration = database.transaction(() => {
      database.exec(sql);
      database.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
        fileName,
        new Date().toISOString()
      );
    });

    applyMigration();
    console.info(JSON.stringify({ event: 'database_migration_applied', version: fileName }));
  }
}
