export class AppError extends Error {
  /**
   * Create an HTTP error with a safe client-facing message.
   * @param {number} status HTTP status code.
   * @param {string} message Safe response message.
   * @param {string|number} code Stable application error code.
   * @param {object|null} [data] Optional machine-readable payload for the client.
   */
  constructor(status, message, code = status, data = null) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

/**
 * Build a 409 conflict error that carries the authoritative server record.
 * @param {string} message Safe client-facing message.
 * @param {object} payload Current server state for reconciliation.
 * @param {string} [code] Stable application error code.
 * @returns {AppError} Conflict error.
 */
export function conflictError(message, payload, code = 'VERSION_CONFLICT') {
  return new AppError(409, message, code, payload);
}
