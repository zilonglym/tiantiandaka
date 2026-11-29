import { hashSessionToken } from '../auth/credentials.js';

/**
 * Attach the hash for the authenticated bearer token to the request.
 * @returns {import('express').RequestHandler} Request middleware.
 */
export function attachSessionTokenHash() {
  return (request, _response, next) => {
    const authorization = request.get('authorization') ?? '';
    const match = /^Bearer ([A-Za-z0-9_-]{20,})$/.exec(authorization);
    if (match) {
      request.sessionTokenHash = hashSessionToken(match[1]);
    }
    next();
  };
}
