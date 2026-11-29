import { downloadBinary, uploadFile } from '../utils/request.js';

/**
 * Download a ZIP archive for the selected range.
 * @param {number} childId Child scope.
 * @param {{from: string, to: string}} range Date range.
 * @returns {Promise<ArrayBuffer>} ZIP bytes.
 */
export function exportArchive(childId, range) {
  return downloadBinary({ url: `/children/${childId}/export`, query: range });
}

/**
 * Import a previously exported ZIP archive.
 * @param {number} childId Child scope.
 * @param {string} filePath Local file path.
 * @returns {Promise<object>} Import counts.
 */
export function importArchive(childId, filePath) {
  return uploadFile({ url: `/children/${childId}/import`, filePath });
}
