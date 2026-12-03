import { request } from '../utils/request.js';

/**
 * List Chinese training check-ins in a date range.
 * @param {number} childId Child scope.
 * @param {{from: string, to: string}} query Range.
 * @returns {Promise<object[]>} Check-ins.
 */
export function listTrainingCheckins(childId, query) {
  return request({ url: `/children/${childId}/training/checkins`, query });
}

/**
 * Create or update the training check-in for a date.
 * @param {number} childId Child scope.
 * @param {{date: string, teacherContent: string, note?: string, clientUuid: string, version?: number}} payload Check-in payload.
 * @returns {Promise<object>} Saved check-in.
 */
export function saveTrainingCheckin(childId, payload) {
  return request({ url: `/children/${childId}/training/checkins`, method: 'PUT', data: payload });
}

/**
 * Delete a training check-in.
 * @param {number} childId Child scope.
 * @param {number} checkinId Check-in id.
 * @returns {Promise<null>} Empty result.
 */
export function deleteTrainingCheckin(childId, checkinId) {
  return request({ url: `/children/${childId}/training/checkins/${checkinId}`, method: 'DELETE' });
}

/**
 * Weekly or monthly training check-in counts.
 * @param {number} childId Child scope.
 * @param {{granularity: 'week'|'month', date: string}} query Stats scope.
 * @returns {Promise<{buckets: object[], total: number}>} Chart buckets.
 */
export function getTrainingStats(childId, query) {
  return request({ url: `/children/${childId}/training/stats`, query });
}

/**
 * List preview plans in a date range.
 * @param {number} childId Child scope.
 * @param {{from: string, to: string}} query Range.
 * @returns {Promise<object[]>} Plans.
 */
export function listPreviewPlans(childId, query) {
  return request({ url: `/children/${childId}/preview-plans`, query });
}

/**
 * Create a structured preview plan.
 * @param {number} childId Child scope.
 * @param {object} payload Plan payload.
 * @returns {Promise<object>} Created plan.
 */
export function createPreviewPlan(childId, payload) {
  return request({ url: `/children/${childId}/preview-plans`, method: 'POST', data: payload });
}

/**
 * Update a preview plan.
 * @param {number} childId Child scope.
 * @param {number} planId Plan id.
 * @param {object} patch Partial payload.
 * @returns {Promise<object>} Updated plan.
 */
export function updatePreviewPlan(childId, planId, patch) {
  return request({ url: `/children/${childId}/preview-plans/${planId}`, method: 'PATCH', data: patch });
}

/**
 * Turn a preview plan into daily tasks.
 * @param {number} childId Child scope.
 * @param {number} planId Plan id.
 * @returns {Promise<{created: object[], skipped: number}>} Apply summary.
 */
export function applyPreviewPlan(childId, planId) {
  return request({ url: `/children/${childId}/preview-plans/${planId}/apply`, method: 'POST' });
}

/**
 * Delete a preview plan.
 * @param {number} childId Child scope.
 * @param {number} planId Plan id.
 * @returns {Promise<null>} Empty result.
 */
export function deletePreviewPlan(childId, planId) {
  return request({ url: `/children/${childId}/preview-plans/${planId}`, method: 'DELETE' });
}
