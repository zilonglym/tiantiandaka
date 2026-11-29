import { hashPassword } from './credentials.js';
import { AppError } from '../errors.js';

const USERNAME_PATTERN = /^[a-zA-Z0-9._-]{3,32}$/;

/**
 * Create an account and its first child atomically.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{username: string, password: string, childName: string}} account Account details.
 * @returns {{id: number, username: string, childId: number, childName: string}} Created records.
 */
export function createAccount(database, { username, password, childName }) {
  const normalizedUsername = username.trim().toLowerCase();
  const normalizedChildName = childName.trim();

  if (!USERNAME_PATTERN.test(normalizedUsername)) {
    throw new AppError(400, '账号须为 3-32 位字母、数字、点、下划线或连字符', 'INVALID_USERNAME');
  }
  if (typeof password !== 'string' || password.length < 12 || password.length > 128) {
    throw new AppError(400, '密码长度须为 12-128 位', 'INVALID_PASSWORD');
  }
  if (!normalizedChildName || normalizedChildName.length > 50) {
    throw new AppError(400, '孩子姓名不能为空且不能超过 50 个字符', 'INVALID_CHILD_NAME');
  }

  const now = new Date().toISOString();
  const insertAccount = database.transaction(() => {
    const userResult = database.prepare(`
      INSERT INTO users (username, password_hash, created_at, updated_at)
      VALUES (?, ?, ?, ?)
    `).run(normalizedUsername, hashPassword(password), now, now);
    const userId = Number(userResult.lastInsertRowid);

    const childResult = database.prepare(`
      INSERT INTO children (name, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?)
    `).run(normalizedChildName, userId, now, now);
    const childId = Number(childResult.lastInsertRowid);

    database.prepare(`
      INSERT INTO user_children (user_id, child_id, created_at)
      VALUES (?, ?, ?)
    `).run(userId, childId, now);

    database.prepare(`
      INSERT INTO audit_log (child_id, actor_user_id, action, entity_type, entity_id, created_at)
      VALUES (?, ?, 'account.created', 'child', ?, ?)
    `).run(childId, userId, String(childId), now);

    return { id: userId, username: normalizedUsername, childId, childName: normalizedChildName };
  });

  try {
    return insertAccount();
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      throw new AppError(409, '账号已存在', 'USERNAME_ALREADY_EXISTS');
    }
    throw error;
  }
}
