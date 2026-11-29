import path from 'node:path';
import { AppError } from '../errors.js';

const STORED_NAME_PATTERN = /^\d+\/\d{4}-\d{2}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{2,5}$/;

/**
 * Whether a value matches the stored attachment name format.
 * @param {unknown} value Candidate stored name.
 * @returns {boolean} True when the format is valid.
 */
export function isStoredName(value) {
  return typeof value === 'string' && STORED_NAME_PATTERN.test(value);
}

/**
 * Resolve a stored attachment name to an absolute path inside the uploads root.
 * @param {string} uploadsRoot Trusted uploads directory.
 * @param {string} storedName Database stored relative name.
 * @returns {string} Absolute file path.
 */
export function resolveStoredPath(uploadsRoot, storedName) {
  if (typeof storedName !== 'string' || !STORED_NAME_PATTERN.test(storedName)) {
    throw new AppError(400, '附件路径不合法', 'INVALID_STORED_NAME');
  }

  const root = path.resolve(uploadsRoot);
  const absolute = path.resolve(root, storedName);
  if (absolute !== root && !absolute.startsWith(`${root}${path.sep}`)) {
    throw new AppError(400, '附件路径不合法', 'INVALID_STORED_NAME');
  }
  return absolute;
}

/**
 * Normalize a client-supplied file name for display.
 * @param {unknown} value Original upload name.
 * @param {string} fallback Name used when the value is empty.
 * @returns {string} Safe display name.
 */
export function normalizeOriginalName(value, fallback = 'attachment') {
  if (typeof value !== 'string') {
    return fallback;
  }
  const cleaned = repairLatin1Utf8(value)
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/]/g, '_')
    .trim();
  return cleaned.slice(0, 180) || fallback;
}

/**
 * Browsers send UTF-8 file names that multipart parsers may expose as latin1.
 * @param {string} value Possibly mis-decoded file name.
 * @returns {string} UTF-8 readable name when the repair is lossless.
 */
function repairLatin1Utf8(value) {
  if (!/[\u0080-\u00ff]/.test(value)) {
    return value;
  }
  const repaired = Buffer.from(value, 'latin1').toString('utf8');
  return repaired.includes('\ufffd') ? value : repaired;
}
