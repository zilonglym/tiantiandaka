import { request } from '../utils/request.js';

/**
 * Load (and generate if needed) the day workspace.
 * @param {number} childId Child scope.
 * @param {string} date Date in YYYY-MM-DD form.
 * @returns {Promise<object>} Workspace payload.
 */
export function getWorkspace(childId, date) {
  return request({ url: `/children/${childId}/workspace`, query: { date } });
}

/**
 * Create a manual extra task.
 * @param {number} childId Child scope.
 * @param {{date: string, title: string, stars: number, plannedMinutes?: number|null, clientUuid: string}} payload Task payload.
 * @returns {Promise<object>} Created task.
 */
export function createExtraTask(childId, payload) {
  return request({ url: `/children/${childId}/tasks`, method: 'POST', data: payload });
}

/**
 * Patch editable task fields.
 * @param {number} childId Child scope.
 * @param {number} taskId Task id.
 * @param {object} patch Fields to update.
 * @returns {Promise<object>} Updated task.
 */
export function updateTask(childId, taskId, patch) {
  return request({ url: `/children/${childId}/tasks/${taskId}`, method: 'PATCH', data: patch });
}

/**
 * Backfill duration for a completed school or family task (administrator only).
 * @param {number} childId Child scope.
 * @param {number} taskId Task id.
 * @param {number} durationSeconds Actual elapsed time.
 * @returns {Promise<object>} Updated task.
 */
export function backfillTaskDuration(childId, taskId, durationSeconds) {
  return request({
    url: `/children/${childId}/tasks/${taskId}/duration`,
    method: 'PATCH',
    data: { durationSeconds }
  });
}

/**
 * Mark a task as done.
 * @param {number} childId Child scope.
 * @param {number} taskId Task id.
 * @param {{clientUuid: string, note?: string, durationSeconds?: number|null}} payload Check payload.
 * @returns {Promise<object>} Updated task.
 */
export function checkTask(childId, taskId, payload) {
  return request({
    url: `/children/${childId}/tasks/${taskId}/check`,
    method: 'POST',
    data: payload
  });
}

/**
 * Undo a completed task.
 * @param {number} childId Child scope.
 * @param {number} taskId Task id.
 * @param {{clientUuid: string}} payload Idempotency key.
 * @returns {Promise<object>} Updated task.
 */
export function uncheckTask(childId, taskId, payload) {
  return request({
    url: `/children/${childId}/tasks/${taskId}/uncheck`,
    method: 'POST',
    data: payload
  });
}

/**
 * Delete a manual extra task.
 * @param {number} childId Child scope.
 * @param {number} taskId Task id.
 * @returns {Promise<null>} Empty result.
 */
export function deleteTask(childId, taskId) {
  return request({ url: `/children/${childId}/tasks/${taskId}`, method: 'DELETE' });
}

/**
 * Star ledger and balance.
 * @param {number} childId Child scope.
 * @param {{from?: string, to?: string, limit?: number}} [query] Optional range.
 * @returns {Promise<{balance: number, entries: object[]}>} Ledger payload.
 */
export function getStars(childId, query) {
  return request({ url: `/children/${childId}/stars`, query });
}
