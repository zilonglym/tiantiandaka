import { AppError } from '../errors.js';

/**
 * Reject requests for children the authenticated user is not linked to.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @returns {import('express').RequestHandler} Authorization middleware.
 */
export function requireChildAccess(database) {
  const selectAccess = database.prepare(
    'SELECT 1 AS allowed FROM user_children WHERE user_id = ? AND child_id = ?'
  );

  return (request, _response, next) => {
    const childId = Number(request.params.childId);
    if (!Number.isInteger(childId) || childId <= 0) {
      return next(new AppError(400, '孩子 ID 不合法', 'INVALID_CHILD_ID'));
    }
    if (!selectAccess.get(request.user.id, childId)) {
      return next(new AppError(403, '无权访问该孩子的数据', 'CHILD_FORBIDDEN'));
    }

    request.childId = childId;
    return next();
  };
}
