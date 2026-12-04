import { request } from '../utils/request.js';

/**
 * Read the review settings (intervals, daily quiz size, English quotas).
 * @param {number} childId Child scope.
 * @returns {Promise<object>} Settings.
 */
export function getReviewSettings(childId) {
  return request({ url: `/children/${childId}/review/settings` });
}

/**
 * Update review settings.
 * @param {number} childId Child scope.
 * @param {object} patch Partial settings.
 * @returns {Promise<object>} Updated settings.
 */
export function updateReviewSettings(childId, patch) {
  return request({ url: `/children/${childId}/review/settings`, method: 'PATCH', data: patch });
}

/**
 * List the reviews due on or before a date.
 * @param {number} childId Child scope.
 * @param {{date: string}} query Date filter.
 * @returns {Promise<{date: string, summary: object, items: object[]}>} Due list.
 */
export function getDueReviews(childId, query) {
  return request({ url: `/children/${childId}/reviews`, query });
}

/**
 * Record a review outcome for one plan.
 * @param {number} childId Child scope.
 * @param {number} planId Review plan id.
 * @param {{result: string, date: string, clientUuid: string, version: number}} payload Outcome.
 * @returns {Promise<object>} Updated plan and next schedule.
 */
export function completeReview(childId, planId, payload) {
  return request({ url: `/children/${childId}/reviews/${planId}/complete`, method: 'POST', data: payload });
}

/**
 * Skip one review without touching mastery.
 * @param {number} childId Child scope.
 * @param {number} planId Review plan id.
 * @returns {Promise<object>} Skipped plan.
 */
export function skipReview(childId, planId) {
  return request({ url: `/children/${childId}/reviews/${planId}/skip`, method: 'POST' });
}

/**
 * Review completion trend for charts.
 * @param {number} childId Child scope.
 * @param {{from: string, to: string}} query Range.
 * @returns {Promise<object[]>} Daily counts.
 */
export function getReviewTrend(childId, query) {
  return request({ url: `/children/${childId}/reviews/trend`, query });
}

/**
 * List knowledge points.
 * @param {number} childId Child scope.
 * @param {{subject?: string, status?: string}} query Filters.
 * @returns {Promise<object[]>} Knowledge points.
 */
export function listKnowledgePoints(childId, query) {
  return request({ url: `/children/${childId}/knowledge-points`, query });
}

/**
 * Create a knowledge point.
 * @param {number} childId Child scope.
 * @param {object} payload Knowledge point payload.
 * @returns {Promise<{knowledgePoint: object, reviewPlan: object|null}>} Created record.
 */
export function createKnowledgePoint(childId, payload) {
  return request({ url: `/children/${childId}/knowledge-points`, method: 'POST', data: payload });
}

/**
 * Update a knowledge point.
 * @param {number} childId Child scope.
 * @param {number} knowledgePointId Knowledge point id.
 * @param {object} patch Partial payload.
 * @returns {Promise<object>} Updated knowledge point.
 */
export function updateKnowledgePoint(childId, knowledgePointId, patch) {
  return request({
    url: `/children/${childId}/knowledge-points/${knowledgePointId}`,
    method: 'PATCH',
    data: patch
  });
}

/**
 * Delete a knowledge point.
 * @param {number} childId Child scope.
 * @param {number} knowledgePointId Knowledge point id.
 * @returns {Promise<null>} Empty result.
 */
export function deleteKnowledgePoint(childId, knowledgePointId) {
  return request({ url: `/children/${childId}/knowledge-points/${knowledgePointId}`, method: 'DELETE' });
}

/**
 * List wrong questions.
 * @param {number} childId Child scope.
 * @param {{status?: string, subject?: string}} query Filters.
 * @returns {Promise<object[]>} Wrong questions.
 */
export function listWrongQuestions(childId, query) {
  return request({ url: `/children/${childId}/wrong-questions`, query });
}

/**
 * Create a wrong question.
 * @param {number} childId Child scope.
 * @param {object} payload Wrong question payload.
 * @returns {Promise<{wrongQuestion: object, reviewPlan: object|null}>} Created record.
 */
export function createWrongQuestion(childId, payload) {
  return request({ url: `/children/${childId}/wrong-questions`, method: 'POST', data: payload });
}

/**
 * Update a wrong question.
 * @param {number} childId Child scope.
 * @param {number} wrongQuestionId Wrong question id.
 * @param {object} patch Partial payload.
 * @returns {Promise<object>} Updated wrong question.
 */
export function updateWrongQuestion(childId, wrongQuestionId, patch) {
  return request({
    url: `/children/${childId}/wrong-questions/${wrongQuestionId}`,
    method: 'PATCH',
    data: patch
  });
}

/**
 * Delete a wrong question.
 * @param {number} childId Child scope.
 * @param {number} wrongQuestionId Wrong question id.
 * @returns {Promise<null>} Empty result.
 */
export function deleteWrongQuestion(childId, wrongQuestionId) {
  return request({ url: `/children/${childId}/wrong-questions/${wrongQuestionId}`, method: 'DELETE' });
}

/**
 * List quiz bank questions.
 * @param {number} childId Child scope.
 * @param {{subject?: string}} query Filters.
 * @returns {Promise<object[]>} Questions.
 */
export function listQuizQuestions(childId, query) {
  return request({ url: `/children/${childId}/quiz/questions`, query });
}

/**
 * Create a quiz bank question.
 * @param {number} childId Child scope.
 * @param {object} payload Question payload.
 * @returns {Promise<object>} Created question.
 */
export function createQuizQuestion(childId, payload) {
  return request({ url: `/children/${childId}/quiz/questions`, method: 'POST', data: payload });
}

/**
 * Update a quiz bank question.
 * @param {number} childId Child scope.
 * @param {number} questionId Question id.
 * @param {object} patch Partial payload.
 * @returns {Promise<object>} Updated question.
 */
export function updateQuizQuestion(childId, questionId, patch) {
  return request({ url: `/children/${childId}/quiz/questions/${questionId}`, method: 'PATCH', data: patch });
}

/**
 * Today's quiz round.
 * @param {number} childId Child scope.
 * @param {{date: string}} query Date filter.
 * @returns {Promise<{round: object, questions: object[], answered: object[], summary: object}>} Quiz payload.
 */
export function getDailyQuiz(childId, query) {
  return request({ url: `/children/${childId}/quiz`, query });
}

/**
 * Start another quiz round after the current round is complete.
 * @param {number} childId Child scope.
 * @param {{date: string}} payload Quiz date.
 * @returns {Promise<{id: number, number: number}>} New quiz round.
 */
export function startDailyQuizRound(childId, payload) {
  return request({ url: `/children/${childId}/quiz/rounds`, method: 'POST', data: payload });
}

/**
 * Submit one quiz answer.
 * @param {number} childId Child scope.
 * @param {{questionId: number, roundId?: number, date: string, answer: string, clientUuid: string}} payload Answer payload.
 * @returns {Promise<object>} Grading result.
 */
export function submitQuizAnswer(childId, payload) {
  return request({ url: `/children/${childId}/quiz/attempts`, method: 'POST', data: payload });
}
