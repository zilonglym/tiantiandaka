import { cp, mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';

/**
 * Create a consistent SQLite snapshot with the attachment directory.
 * @param {{database: import('better-sqlite3').Database, backupsPath: string, uploadsPath: string, retentionDays: number}} options Backup configuration.
 * @returns {Promise<string>} Final snapshot directory path.
 */
export async function createBackup({ database, backupsPath, uploadsPath, retentionDays }) {
  await mkdir(backupsPath, { recursive: true });
  const timestamp = new Date().toISOString().replaceAll(':', '-');
  const finalDirectory = path.join(backupsPath, timestamp);
  const temporaryDirectory = `${finalDirectory}.partial`;

  await rm(temporaryDirectory, { recursive: true, force: true });
  await mkdir(temporaryDirectory, { recursive: true });

  try {
    await database.backup(path.join(temporaryDirectory, 'app.sqlite'));
    await cp(uploadsPath, path.join(temporaryDirectory, 'uploads'), {
      recursive: true,
      force: true
    });
    await rename(temporaryDirectory, finalDirectory);
    await removeExpiredBackups(backupsPath, retentionDays);
    console.info(JSON.stringify({ event: 'backup_completed', path: finalDirectory }));
    return finalDirectory;
  } catch (error) {
    await rm(temporaryDirectory, { recursive: true, force: true });
    throw error;
  }
}

async function removeExpiredBackups(backupsPath, retentionDays) {
  const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  const entries = await readdir(backupsPath, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.endsWith('.partial')) {
      continue;
    }
    const entryPath = path.join(backupsPath, entry.name);
    const entryStats = await stat(entryPath);
    if (entryStats.mtimeMs < cutoff) {
      await rm(entryPath, { recursive: true, force: true });
    }
  }
}

/**
 * Schedule one backup per day at the configured local hour.
 * @param {() => Promise<unknown>} runBackup Backup operation.
 * @param {number} backupHour Local hour, 0-23.
 * @returns {NodeJS.Timeout} Timer handle to cancel during shutdown.
 */
export function scheduleDailyBackup(runBackup, backupHour) {
  let timer;
  let running = false;

  const scheduleNext = () => {
    const now = new Date();
    const next = new Date(now);
    next.setHours(backupHour, 0, 0, 0);
    if (next <= now) {
      next.setDate(next.getDate() + 1);
    }

    timer = setTimeout(async () => {
      if (!running) {
        running = true;
        try {
          await runBackup();
        } catch (error) {
          console.error(JSON.stringify({
            event: 'backup_failed',
            message: error instanceof Error ? error.message : 'Unknown error'
          }));
        } finally {
          running = false;
        }
      }
      scheduleNext();
    }, next.getTime() - now.getTime());
    timer.unref();
  };

  scheduleNext();
  return timer;
}
