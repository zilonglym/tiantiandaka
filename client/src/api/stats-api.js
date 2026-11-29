import { request } from '../utils/request.js';

/**
 * Load aggregated statistics for a range.
 * @param {number} childId Child scope.
 * @param {{from: string, to: string}} range Date range.
 * @returns {Promise<object>} Stats payload.
 */
export function getStats(childId, range) {
  return request({ url: `/children/${childId}/stats`, query: range });
}
