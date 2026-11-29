import { request } from '../utils/request.js';

/**
 * List growth journals in a range.
 * @param {number} childId Child scope.
 * @param {{from: string, to: string}} range Date range.
 * @returns {Promise<{range: object, entries: object[]}>} Journal payload.
 */
export function listJournals(childId, range) {
  return request({ url: `/children/${childId}/journals`, query: range });
}

/**
 * Save the growth journal for a date.
 * @param {number} childId Child scope.
 * @param {string} date Date in YYYY-MM-DD form.
 * @param {{content: string, clientUuid: string, version?: number}} payload Journal payload.
 * @returns {Promise<object>} Saved journal.
 */
export function saveJournal(childId, date, payload) {
  return request({
    url: `/children/${childId}/journals/${date}`,
    method: 'PUT',
    data: payload
  });
}

/**
 * List basketball records in a range.
 * @param {number} childId Child scope.
 * @param {{from: string, to: string}} range Date range.
 * @returns {Promise<{range: object, records: object[]}>} Sports payload.
 */
export function listSports(childId, range) {
  return request({ url: `/children/${childId}/sports`, query: range });
}

/**
 * Create a basketball record.
 * @param {number} childId Child scope.
 * @param {{date: string, durationSeconds: number, goals: number, coachNote: string, selfNote: string, clientUuid: string}} payload Record payload.
 * @returns {Promise<object>} Created record.
 */
export function createSport(childId, payload) {
  return request({ url: `/children/${childId}/sports`, method: 'POST', data: payload });
}

/**
 * Update a basketball record.
 * @param {number} childId Child scope.
 * @param {number} recordId Record id.
 * @param {object} patch Fields to update.
 * @returns {Promise<object>} Updated record.
 */
export function updateSport(childId, recordId, patch) {
  return request({ url: `/children/${childId}/sports/${recordId}`, method: 'PATCH', data: patch });
}

/**
 * Delete a basketball record.
 * @param {number} childId Child scope.
 * @param {number} recordId Record id.
 * @returns {Promise<null>} Empty result.
 */
export function deleteSport(childId, recordId) {
  return request({ url: `/children/${childId}/sports/${recordId}`, method: 'DELETE' });
}
