import { AppError } from '../errors.js';
import { diffDays, isDateString } from './date.js';

const CLIENT_UUID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * Validate a required YYYY-MM-DD date.
 * @param {unknown} value Candidate value.
 * @param {string} [field] Field name used in error messages.
 * @returns {string} The validated date.
 */
export function parseDate(value, field = '日期') {
  if (!isDateString(value)) {
    throw new AppError(400, `${field}格式应为 YYYY-MM-DD`, 'INVALID_DATE');
  }
  return value;
}

/**
 * Validate an optional date; empty values become null.
 * @param {unknown} value Candidate value.
 * @param {string} [field] Field name used in error messages.
 * @returns {string|null} Validated date or null.
 */
export function parseOptionalDate(value, field = '日期') {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  return parseDate(value, field);
}

/**
 * Validate a client-generated idempotency key.
 * @param {unknown} value Candidate value.
 * @param {string} [field] Field name used in error messages.
 * @returns {string} The validated key.
 */
export function parseClientUuid(value, field = 'clientUuid') {
  if (typeof value !== 'string' || !CLIENT_UUID_PATTERN.test(value)) {
    throw new AppError(400, `${field} 须为 8-64 位字母、数字、下划线或连字符`, 'INVALID_CLIENT_UUID');
  }
  return value;
}

/**
 * Validate an integer with optional bounds.
 * @param {unknown} value Candidate value.
 * @param {{field: string, min?: number, max?: number, defaultValue?: number}} options Bounds and default.
 * @returns {number} Validated integer.
 */
export function parseInteger(value, { field, min, max, defaultValue }) {
  if (value === undefined || value === null || value === '') {
    if (defaultValue !== undefined) {
      return defaultValue;
    }
    throw new AppError(400, `${field}不能为空`, 'INVALID_NUMBER');
  }
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(parsed)) {
    throw new AppError(400, `${field}须为整数`, 'INVALID_NUMBER');
  }
  if (min !== undefined && parsed < min) {
    throw new AppError(400, `${field}不能小于 ${min}`, 'INVALID_NUMBER');
  }
  if (max !== undefined && parsed > max) {
    throw new AppError(400, `${field}不能大于 ${max}`, 'INVALID_NUMBER');
  }
  return parsed;
}

/**
 * Validate optional text with a maximum length.
 * @param {unknown} value Candidate value.
 * @param {{field: string, maxLength: number, defaultValue?: string}} options Limits.
 * @returns {string} Validated text.
 */
export function parseText(value, { field, maxLength, defaultValue = '' }) {
  if (value === undefined || value === null) {
    return defaultValue;
  }
  if (typeof value !== 'string') {
    throw new AppError(400, `${field}须为文本`, 'INVALID_TEXT');
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    throw new AppError(400, `${field}不能超过 ${maxLength} 个字符`, 'INVALID_TEXT');
  }
  return trimmed;
}

/**
 * Validate required text with a maximum length.
 * @param {unknown} value Candidate value.
 * @param {{field: string, maxLength: number}} options Limits.
 * @returns {string} Validated non-empty text.
 */
export function parseRequiredText(value, { field, maxLength }) {
  const text = parseText(value, { field, maxLength });
  if (!text) {
    throw new AppError(400, `${field}不能为空`, 'INVALID_TEXT');
  }
  return text;
}

const SUBJECT_PATTERN = /^[a-z_]{2,24}$/;

/**
 * Validate a subject key such as `chinese`, `math` or `english`.
 * @param {unknown} value Candidate value.
 * @param {string} [field] Field name used in error messages.
 * @returns {string} Validated subject key.
 */
export function parseSubjectKey(value, field = '学科') {
  const subject = parseRequiredText(value, { field, maxLength: 24 });
  if (!SUBJECT_PATTERN.test(subject)) {
    throw new AppError(400, `${field}须为小写字母或下划线`, 'INVALID_SUBJECT');
  }
  return subject;
}

/**
 * Validate an optional ISO timestamp.
 * @param {unknown} value Candidate value.
 * @param {string} [field] Field name used in error messages.
 * @returns {string|null} Normalized ISO timestamp or null.
 */
export function parseOptionalTimestamp(value, field = '时间') {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new AppError(400, `${field}格式不正确`, 'INVALID_TIMESTAMP');
  }
  return date.toISOString();
}

/**
 * Validate a date range query with a bounded span.
 * @param {{from?: unknown, to?: unknown}} query Request query values.
 * @param {{defaultDays?: number, maxDays?: number, today: string}} options Range defaults.
 * @returns {{from: string, to: string}} Inclusive date range.
 */
export function parseDateRange(query, { defaultDays = 14, maxDays = 92, today }) {
  const to = parseOptionalDate(query?.to, '结束日期') ?? today;
  const from = parseOptionalDate(query?.from, '开始日期');
  const effectiveFrom = from ?? shiftDays(to, -(defaultDays - 1));

  if (effectiveFrom > to) {
    throw new AppError(400, '开始日期不能晚于结束日期', 'INVALID_DATE_RANGE');
  }
  if (diffDays(effectiveFrom, to) + 1 > maxDays) {
    throw new AppError(400, `日期范围不能超过 ${maxDays} 天`, 'DATE_RANGE_TOO_LARGE');
  }
  return { from: effectiveFrom, to };
}

function shiftDays(dateString, days) {
  const date = new Date(`${dateString}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
