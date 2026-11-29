import { mkdir } from 'node:fs/promises';
import { createApp } from './app.js';
import { createBackup, scheduleDailyBackup } from './backup/backup-service.js';
import { openDatabase } from './database/database.js';
import { getConfig } from './config.js';

const config = getConfig();
await Promise.all([
  mkdir(config.uploadsPath, { recursive: true }),
  mkdir(config.backupsPath, { recursive: true })
]);

const database = openDatabase(config.databasePath);
const app = createApp(database, {
  frontendPath: config.frontendPath,
  uploadsPath: config.uploadsPath
});
const server = app.listen(config.port, '0.0.0.0', () => {
  console.info(JSON.stringify({
    event: 'server_started',
    port: config.port,
    timezone: process.env.TZ ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  }));
});

const backupTimer = scheduleDailyBackup(
  () => createBackup({
    database,
    backupsPath: config.backupsPath,
    uploadsPath: config.uploadsPath,
    retentionDays: config.backupRetentionDays
  }),
  config.backupHour
);

let shuttingDown = false;
const shutdown = (signal) => {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  clearTimeout(backupTimer);
  console.info(JSON.stringify({ event: 'server_stopping', signal }));
  server.close((error) => {
    database.close();
    if (error) {
      console.error(JSON.stringify({ event: 'server_shutdown_failed', message: error.message }));
      process.exitCode = 1;
    }
  });
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
