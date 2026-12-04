import { randomBytes } from 'node:crypto';
import { AppError } from '../errors.js';
import { hashPassword, hashSessionToken } from './credentials.js';
import { validateAccountCredentials } from './account-service.js';
import { writeAudit } from '../services/audit-service.js';

function requireManagedChild(database, adminId, childId) {
  const child = database.prepare(`
    SELECT children.id, children.name FROM children
    INNER JOIN user_children ON user_children.child_id = children.id
    WHERE children.id = ? AND user_children.user_id = ?
  `).get(childId, adminId);
  if (!child) {
    throw new AppError(404, '孩子不存在或不属于当前管理员', 'CHILD_NOT_FOUND');
  }
  return child;
}

function requireManagedUser(database, adminId, targetUserId) {
  const user = database.prepare(`
    SELECT DISTINCT users.id, users.username, users.is_admin
    FROM users
    INNER JOIN user_children AS target_children ON target_children.user_id = users.id
    INNER JOIN user_children AS admin_children ON admin_children.child_id = target_children.child_id
    WHERE users.id = ? AND admin_children.user_id = ?
  `).get(targetUserId, adminId);
  if (!user) {
    throw new AppError(404, '家庭成员不存在', 'USER_NOT_FOUND');
  }
  return user;
}

export function getAdminOverview(database, { adminId }) {
  const children = database.prepare(`
    SELECT children.id, children.name
    FROM children
    INNER JOIN user_children ON user_children.child_id = children.id
    WHERE user_children.user_id = ?
    ORDER BY children.id
  `).all(adminId);
  const childIds = children.map((child) => child.id);
  if (!childIds.length) {
    return { children, users: [] };
  }
  const placeholders = childIds.map(() => '?').join(', ');
  const rows = database.prepare(`
    SELECT users.id, users.username, users.is_admin, user_children.child_id,
           children.name AS child_name
    FROM users
    INNER JOIN user_children ON user_children.user_id = users.id
    INNER JOIN children ON children.id = user_children.child_id
    WHERE user_children.child_id IN (${placeholders})
    ORDER BY users.username, children.id
  `).all(...childIds);
  const usersById = new Map();
  for (const row of rows) {
    let user = usersById.get(row.id);
    if (!user) {
      user = { id: row.id, username: row.username, isAdmin: Boolean(row.is_admin), children: [] };
      usersById.set(row.id, user);
    }
    user.children.push({ id: row.child_id, name: row.child_name });
  }
  return { children, users: [...usersById.values()] };
}

export function createManagedChild(database, { adminId, name }) {
  const childName = typeof name === 'string' ? name.trim() : '';
  if (!childName || childName.length > 50) {
    throw new AppError(400, '孩子姓名不能为空且不能超过 50 个字符', 'INVALID_CHILD_NAME');
  }
  const now = new Date().toISOString();
  const result = database.transaction(() => {
    const child = database.prepare(`
      INSERT INTO children (name, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?)
    `).run(childName, adminId, now, now);
    const childId = Number(child.lastInsertRowid);
    database.prepare(`
      INSERT INTO user_children (user_id, child_id, created_at) VALUES (?, ?, ?)
    `).run(adminId, childId, now);
    writeAudit(database, {
      childId,
      userId: adminId,
      action: 'child.created',
      entityType: 'child',
      entityId: childId,
      detail: { name: childName }
    });
    return { id: childId, name: childName };
  });
  return result();
}

export function createRegistrationInvite(database, { adminId, childId, expiresInDays = 7 }) {
  const child = requireManagedChild(database, adminId, childId);
  const days = Number(expiresInDays);
  if (!Number.isInteger(days) || days < 1 || days > 30) {
    throw new AppError(400, '邀请码有效期需为 1-30 天', 'INVALID_INVITE_EXPIRY');
  }
  const inviteCode = randomBytes(32).toString('base64url');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
  database.prepare(`
    INSERT INTO registration_invites (token_hash, child_id, created_by, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(hashSessionToken(inviteCode), child.id, adminId, expiresAt, now.toISOString());
  writeAudit(database, {
    childId: child.id,
    userId: adminId,
    action: 'registration_invite.created',
    entityType: 'registration_invite',
    detail: { expiresAt }
  });
  return { inviteCode, child, expiresAt };
}

export function grantChildAccess(database, { adminId, targetUserId, childId }) {
  requireManagedChild(database, adminId, childId);
  const target = requireManagedUser(database, adminId, targetUserId);
  const now = new Date().toISOString();
  const result = database.prepare(`
    INSERT OR IGNORE INTO user_children (user_id, child_id, created_at) VALUES (?, ?, ?)
  `).run(target.id, childId, now);
  if (result.changes) {
    writeAudit(database, {
      childId,
      userId: adminId,
      action: 'child.access_granted',
      entityType: 'user',
      entityId: target.id,
      detail: { username: target.username }
    });
  }
  return { granted: result.changes === 1 };
}

export function revokeChildAccess(database, { adminId, targetUserId, childId }) {
  if (adminId === targetUserId) {
    throw new AppError(400, '管理员不能移除自己的孩子访问权限', 'CANNOT_REVOKE_SELF');
  }
  requireManagedChild(database, adminId, childId);
  const target = requireManagedUser(database, adminId, targetUserId);
  const result = database.prepare(
    'DELETE FROM user_children WHERE user_id = ? AND child_id = ?'
  ).run(target.id, childId);
  if (result.changes) {
    writeAudit(database, {
      childId,
      userId: adminId,
      action: 'child.access_revoked',
      entityType: 'user',
      entityId: target.id,
      detail: { username: target.username }
    });
  }
  return { revoked: result.changes === 1 };
}

export function resetMemberPassword(database, { adminId, targetUserId, password }) {
  const { cleanPassword } = validateAccountCredentials('valid-user', password);
  const target = requireManagedUser(database, adminId, targetUserId);
  const now = new Date().toISOString();
  database.transaction(() => {
    database.prepare('UPDATE users SET password_hash = ?, updated_at = ?, version = version + 1 WHERE id = ?')
      .run(hashPassword(cleanPassword), now, target.id);
    database.prepare('DELETE FROM sessions WHERE user_id = ?').run(target.id);
    writeAudit(database, {
      childId: null,
      userId: adminId,
      action: 'account.password_reset',
      entityType: 'user',
      entityId: target.id,
      detail: { username: target.username }
    });
  })();
  return { reset: true, username: target.username };
}
