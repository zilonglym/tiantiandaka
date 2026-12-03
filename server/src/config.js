import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = Number.parseInt(process.env.APP_PORT ?? '8080', 10);
const DEFAULT_FRONTEND_PATH = fileURLToPath(
  new URL('../../client/dist', import.meta.url)
);
// Local development and CLI scripts keep data inside the repository.
// Docker always overrides these with /data/* through the environment.
const DEFAULT_DATA_ROOT = fileURLToPath(new URL('../../data/', import.meta.url));

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  throw new Error('APP_PORT must be a valid TCP port');
}

/**
 * Resolve runtime settings from the environment.
 * @returns {{port: number, databasePath: string, uploadsPath: string, backupsPath: string, backupHour: number, backupRetentionDays: number, sessionDurationDays: number, frontendPath: string}}
 */
export function getConfig() {
  const backupHour = Number.parseInt(process.env.APP_BACKUP_HOUR ?? '2', 10);
  const backupRetentionDays = Number.parseInt(process.env.APP_BACKUP_RETENTION_DAYS ?? '14', 10);
  const sessionDurationDays = Number.parseInt(process.env.APP_SESSION_DAYS ?? '14', 10);

  if (!Number.isInteger(backupHour) || backupHour < 0 || backupHour > 23) {
    throw new Error('APP_BACKUP_HOUR must be between 0 and 23');
  }
  if (!Number.isInteger(backupRetentionDays) || backupRetentionDays < 1) {
    throw new Error('APP_BACKUP_RETENTION_DAYS must be a positive integer');
  }
  if (!Number.isInteger(sessionDurationDays) || sessionDurationDays < 1) {
    throw new Error('APP_SESSION_DAYS must be a positive integer');
  }

  return {
    port: PORT,
    databasePath: path.resolve(process.env.APP_DATABASE_PATH ?? path.join(DEFAULT_DATA_ROOT, 'db/app.sqlite')),
    uploadsPath: path.resolve(process.env.APP_UPLOADS_PATH ?? path.join(DEFAULT_DATA_ROOT, 'uploads')),
    backupsPath: path.resolve(process.env.APP_BACKUPS_PATH ?? path.join(DEFAULT_DATA_ROOT, 'backups')),
    backupHour,
    backupRetentionDays,
    sessionDurationDays,
    frontendPath: path.resolve(process.env.APP_FRONTEND_PATH ?? DEFAULT_FRONTEND_PATH)
  };
}
