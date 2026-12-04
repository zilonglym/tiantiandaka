import { hashPassword, hashSessionToken } from './credentials.js';
import { AppError } from '../errors.js';

const USERNAME_PATTERN = /^[a-zA-Z0-9._-]{3,32}$/;

/**
 * Create an account and its first child atomically.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{username: string, password: string, childName: string}} account Account details.
 * @returns {{id: number, username: string, childId: number, childName: string}} Created records.
 */
export function createAccount(database, { username, password, childName }) {
  const { normalizedUsername, cleanPassword } = validateAccountCredentials(username, password);
  const normalizedChildName = typeof childName === 'string' ? childName.trim() : '';
  if (!normalizedChildName || normalizedChildName.length > 50) {
    throw new AppError(400, '孩子姓名不能为空且不能超过 50 个字符', 'INVALID_CHILD_NAME');
  }

  const now = new Date().toISOString();
  const insertAccount = database.transaction(() => {
    const userResult = database.prepare(`
      INSERT INTO users (username, password_hash, created_at, updated_at)
      VALUES (?, ?, ?, ?)
    `).run(normalizedUsername, hashPassword(cleanPassword), now, now);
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

/**
 * Validate and normalize a new account's login credentials.
 * @param {unknown} username Raw username.
 * @param {unknown} password Raw password.
 * @returns {{normalizedUsername: string, cleanPassword: string}} Validated values.
 */
export function validateAccountCredentials(username, password) {
  const normalizedUsername = typeof username === 'string' ? username.trim().toLowerCase() : '';
  if (!USERNAME_PATTERN.test(normalizedUsername)) {
    throw new AppError(400, '账号须为 3-32 位字母、数字、点、下划线或连字符', 'INVALID_USERNAME');
  }
  if (typeof password !== 'string' || password.length < 12 || password.length > 128) {
    throw new AppError(400, '密码长度须为 12-128 位', 'INVALID_PASSWORD');
  }
  return { normalizedUsername, cleanPassword: password };
}

/**
 * Register an account using a one-time invitation issued by an administrator.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{username: string, password: string, inviteCode: string}} options Registration details.
 * @returns {{id: number, username: string, childId: number, childName: string}} Created account scope.
 */
export function registerInvitedAccount(database, { username, password, inviteCode }) {
  const { normalizedUsername, cleanPassword } = validateAccountCredentials(username, password);
  if (typeof inviteCode !== 'string' || inviteCode.trim().length < 20 || inviteCode.trim().length > 128) {
    throw new AppError(400, '请输入有效的邀请码', 'INVALID_INVITATION');
  }
  const now = new Date().toISOString();
  const redeem = database.transaction(() => {
    const invitation = database.prepare(`
      SELECT * FROM registration_invites
      WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?
    `).get(hashSessionToken(inviteCode.trim()), now);
    if (!invitation) {
      throw new AppError(400, '邀请码无效、已过期或已使用', 'INVALID_INVITATION');
    }

    const userResult = database.prepare(`
      INSERT INTO users (username, password_hash, created_at, updated_at)
      VALUES (?, ?, ?, ?)
    `).run(normalizedUsername, hashPassword(cleanPassword), now, now);
    const userId = Number(userResult.lastInsertRowid);
    database.prepare(`
      INSERT INTO user_children (user_id, child_id, created_at) VALUES (?, ?, ?)
    `).run(userId, invitation.child_id, now);

    const claimed = database.prepare(`
      UPDATE registration_invites SET used_at = ?, used_by = ?
      WHERE id = ? AND used_at IS NULL
    `).run(now, userId, invitation.id);
    if (claimed.changes !== 1) {
      throw new AppError(409, '邀请码已被使用', 'INVITATION_ALREADY_USED');
    }

    database.prepare(`
      INSERT INTO audit_log (child_id, actor_user_id, action, entity_type, entity_id, created_at)
      VALUES (?, ?, 'account.registered', 'user', ?, ?)
    `).run(invitation.child_id, userId, String(userId), now);
    const child = database.prepare('SELECT id, name FROM children WHERE id = ?').get(invitation.child_id);
    return { id: userId, username: normalizedUsername, childId: child.id, childName: child.name };
  });

  try {
    return redeem();
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      throw new AppError(409, '账号已存在', 'USERNAME_ALREADY_EXISTS');
    }
    throw error;
  }
}
