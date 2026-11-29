const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Check whether a value is a real calendar date in YYYY-MM-DD form.
 * @param {unknown} value Candidate value.
 * @returns {boolean} True for a valid date string.
 */
export function isDateString(value) {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * Weekday index where 0 is Monday and 6 is Sunday.
 * @param {string} dateString Date in YYYY-MM-DD form.
 * @returns {number} Weekday index 0-6.
 */
export function weekdayIndex(dateString) {
  const date = new Date(`${dateString}T00:00:00Z`);
  return (date.getUTCDay() + 6) % 7;
}

/**
 * Whether the date is Saturday or Sunday.
 * @param {string} dateString Date in YYYY-MM-DD form.
 * @returns {boolean} True for weekend dates.
 */
export function isWeekend(dateString) {
  return weekdayIndex(dateString) >= 5;
}

/**
 * Format the server's local date as YYYY-MM-DD.
 * @param {Date} [date] Date to format, defaults to now.
 * @returns {string} Local calendar date.
 */
export function localDateString(date = new Date()) {
  return date.toLocaleDateString('sv-SE');
}

/**
 * Shift a date string by a number of days.
 * @param {string} dateString Date in YYYY-MM-DD form.
 * @param {number} days Days to add, can be negative.
 * @returns {string} Shifted date in YYYY-MM-DD form.
 */
export function addDays(dateString, days) {
  const date = new Date(`${dateString}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/**
 * Difference in whole days between two date strings.
 * @param {string} from Start date.
 * @param {string} to End date.
 * @returns {number} Day count, positive when `to` is later.
 */
export function diffDays(from, to) {
  return Math.round(
    (new Date(`${to}T00:00:00Z`) - new Date(`${from}T00:00:00Z`)) / 86_400_000
  );
}

/**
 * List every date between two inclusive bounds.
 * @param {string} from Start date in YYYY-MM-DD form.
 * @param {string} to End date in YYYY-MM-DD form.
 * @returns {string[]} Ascending list of dates.
 */
export function listDates(from, to) {
  const dates = [];
  let current = from;
  while (current <= to) {
    dates.push(current);
    current = addDays(current, 1);
  }
  return dates;
}
