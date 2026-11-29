const WEEKDAY_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

/**
 * Today's local date as YYYY-MM-DD.
 * @returns {string} Date string.
 */
export function todayString() {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60_000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
}

/**
 * Shift a YYYY-MM-DD date string.
 * @param {string} dateString Source date.
 * @param {number} days Day delta.
 * @returns {string} Shifted date.
 */
export function shiftDate(dateString, days) {
  const date = new Date(`${dateString}T00:00:00`);
  date.setDate(date.getDate() + days);
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
}

/**
 * Friendly Chinese date label such as 11月30日 周一.
 * @param {string} dateString Date in YYYY-MM-DD form.
 * @returns {string} Display label.
 */
export function formatDateLabel(dateString) {
  const date = new Date(`${dateString}T00:00:00`);
  if (Number.isNaN(date.getTime())) {
    return dateString;
  }
  const index = (date.getDay() + 6) % 7;
  return `${date.getMonth() + 1}月${date.getDate()}日 ${WEEKDAY_LABELS[index]}`;
}

/**
 * Clock label for an ISO timestamp.
 * @param {string|null} isoTime ISO timestamp.
 * @returns {string} HH:mm or empty string.
 */
export function formatClock(isoTime) {
  if (!isoTime) {
    return '';
  }
  const date = new Date(isoTime);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/**
 * Human readable duration.
 * @param {number|null} seconds Duration in seconds.
 * @returns {string} Label such as 12 分 30 秒.
 */
export function formatDuration(seconds) {
  if (seconds === null || seconds === undefined) {
    return '';
  }
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) {
    return `${total} 秒`;
  }
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  if (minutes < 60) {
    return rest ? `${minutes} 分 ${rest} 秒` : `${minutes} 分钟`;
  }
  const hours = Math.floor(minutes / 60);
  return `${hours} 小时 ${minutes % 60} 分`;
}

/**
 * Duration in whole minutes for compact summaries.
 * @param {number|null} seconds Duration in seconds.
 * @returns {string} Label such as 25 分钟.
 */
export function formatMinutes(seconds) {
  if (!seconds) {
    return '0 分钟';
  }
  return `${Math.round(seconds / 60)} 分钟`;
}

/**
 * Seconds elapsed between an ISO start time and now.
 * @param {string} startedAt ISO timestamp.
 * @param {number} nowMs Current epoch milliseconds.
 * @returns {number} Elapsed seconds.
 */
export function elapsedSeconds(startedAt, nowMs) {
  const start = new Date(startedAt).getTime();
  if (Number.isNaN(start)) {
    return 0;
  }
  return Math.max(0, Math.round((nowMs - start) / 1000));
}

/**
 * Generate a client uuid accepted by the API (8-64 chars, A-Z a-z 0-9 _ -).
 * @param {string} [prefix] Short readable prefix.
 * @returns {string} Unique key.
 */
export function createClientUuid(prefix = 'c') {
  const random = Math.random().toString(36).slice(2, 10);
  const time = Date.now().toString(36);
  return `${prefix}-${time}-${random}`;
}

/**
 * Clamp a number into a range.
 * @param {number} value Input value.
 * @param {number} min Lower bound.
 * @param {number} max Upper bound.
 * @returns {number} Clamped value.
 */
export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
