import { hashSessionToken } from './credentials.js';
import { AppError } from '../errors.js';

/**
 * Require a valid, unexpired bearer session and attach its user to the request.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @returns {import('express').RequestHandler} Authentication middleware.
 */
export function requireAuth(database) {
  const selectSession = database.prepare(`
    SELECT users.id, users.username, users.is_admin
    FROM sessions
    INNER JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `);

  return (request, _response, next) => {
    const authorization = request.get('authorization') ?? '';
    const match = /^Bearer ([A-Za-z0-9_-]{20,})$/.exec(authorization);
    if (!match) {
      return next(new AppError(401, '请先登录', 'AUTH_REQUIRED'));
    }

    const user = selectSession.get(hashSessionToken(match[1]), new Date().toISOString());
    if (!user) {
      return next(new AppError(401, '登录已过期，请重新登录', 'SESSION_EXPIRED'));
    }

    request.user = { id: user.id, username: user.username, isAdmin: Boolean(user.is_admin) };
    return next();
  };
}

/**
 * Restrict a route to accounts explicitly designated as administrators.
 * @returns {import('express').RequestHandler} Administrator middleware.
 */
export function requireAdmin() {
  return (request, _response, next) => {
    if (!request.user?.isAdmin) {
      return next(new AppError(403, '仅管理员可以执行此操作', 'ADMIN_REQUIRED'));
    }
    return next();
  };
}
