import { request } from '../utils/request.js';

/**
 * List English words.
 * @param {number} childId Child scope.
 * @param {{status?: string, scope?: string, query?: string}} query Filters.
 * @returns {Promise<object[]>} Words.
 */
export function listWords(childId, query) {
  return request({ url: `/children/${childId}/english/words`, query });
}

export function listWordCategories(childId) {
  return request({ url: `/children/${childId}/english/categories` });
}

/**
 * Create one word.
 * @param {number} childId Child scope.
 * @param {object} payload Word payload.
 * @returns {Promise<object>} Created word.
 */
export function createWord(childId, payload) {
  return request({ url: `/children/${childId}/english/words`, method: 'POST', data: payload });
}

/**
 * Bulk import words from pasted text (line format or JSON array).
 * @param {number} childId Child scope.
 * @param {{text: string, format?: 'lines'|'json', scope?: string, status?: string}} payload Import payload; line/JSON entries support pos/词性 and categoryCode/分类.
 * @returns {Promise<{created: number, skipped: number, invalid: number, format: string}>} Import summary.
 */
export function importWords(childId, payload) {
  return request({ url: `/children/${childId}/english/words/import`, method: 'POST', data: payload });
}

/**
 * Update a word.
 * @param {number} childId Child scope.
 * @param {number} wordId Word id.
 * @param {object} patch Partial payload.
 * @returns {Promise<object>} Updated word.
 */
export function updateWord(childId, wordId, patch) {
  return request({ url: `/children/${childId}/english/words/${wordId}`, method: 'PATCH', data: patch });
}

/**
 * Delete a word.
 * @param {number} childId Child scope.
 * @param {number} wordId Word id.
 * @returns {Promise<null>} Empty result.
 */
export function deleteWord(childId, wordId) {
  return request({ url: `/children/${childId}/english/words/${wordId}`, method: 'DELETE' });
}

/**
 * Today's new and review words.
 * @param {number} childId Child scope.
 * @param {{date: string}} query Date filter.
 * @returns {Promise<{newWords: object[], reviewWords: object[], quota: object}>} Daily words.
 */
export function getDailyWords(childId, query) {
  return request({ url: `/children/${childId}/english/daily`, query });
}

/**
 * Weekly plan / morning reading templates.
 * @param {number} childId Child scope.
 * @param {{kind?: string}} query Filter.
 * @returns {Promise<object[]>} Templates.
 */
export function listWeekTemplates(childId, query) {
  return request({ url: `/children/${childId}/english/templates`, query });
}

/**
 * Update one week template.
 * @param {number} childId Child scope.
 * @param {number} templateId Template id.
 * @param {object} patch Partial payload.
 * @returns {Promise<object>} Updated template.
 */
export function updateWeekTemplate(childId, templateId, patch) {
  return request({ url: `/children/${childId}/english/templates/${templateId}`, method: 'PATCH', data: patch });
}

/**
 * Generate the next seven days of English tasks from the study templates.
 * @param {number} childId Child scope.
 * @param {{startDate?: string}} payload Optional start date.
 * @returns {Promise<{created: object[], skipped: number}>} Generation summary.
 */
export function generateWeekTasks(childId, payload) {
  return request({ url: `/children/${childId}/english/week-tasks`, method: 'POST', data: payload });
}

/**
 * Today's ten-minute morning reading list.
 * @param {number} childId Child scope.
 * @param {{date: string}} query Date filter.
 * @returns {Promise<{items: object[], totalMinutes: number}>} Reading plan.
 */
export function getMorningReading(childId, query) {
  return request({ url: `/children/${childId}/english/morning-reading`, query });
}
