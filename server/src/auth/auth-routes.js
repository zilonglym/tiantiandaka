import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { createSessionToken, hashPassword, verifyPassword } from './credentials.js';
import { requireAuth } from './auth-middleware.js';
import { registerInvitedAccount } from './account-service.js';
import { AppError } from '../errors.js';

const SESSION_DAYS = Number.parseInt(process.env.APP_SESSION_DAYS ?? '14', 10);
const DUMMY_PASSWORD_HASH = hashPassword('credential-check-for-unknown-user');

/**
 * Register login, logout, current-user, and child-scope routes.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @returns {import('express').Router} Router mounted at /api.
 */
export function createAuthRouter(database) {
  const router = Router();
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { code: 429, message: '尝试次数过多，请 15 分钟后再试', data: null }
  });
  const registrationLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 8,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { code: 429, message: '注册尝试过多，请稍后再试', data: null }
  });

  const findUser = database.prepare(
    'SELECT id, username, password_hash, is_admin FROM users WHERE username = ?'
  );
  const createSession = database.prepare(`
    INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `);
  const deleteExpiredSessions = database.prepare('DELETE FROM sessions WHERE expires_at <= ?');
  const deleteSession = database.prepare('DELETE FROM sessions WHERE token_hash = ?');
  const findChildren = database.prepare(`
    SELECT children.id, children.name
    FROM children
    INNER JOIN user_children ON user_children.child_id = children.id
    WHERE user_children.user_id = ?
    ORDER BY children.id
  `);
  const createLoginSession = (userId) => {
    const { token, tokenHash } = createSessionToken();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + SESSION_DAYS * 24 * 60 * 60 * 1000);
    deleteExpiredSessions.run(now.toISOString());
    createSession.run(tokenHash, userId, expiresAt.toISOString(), now.toISOString());
    return { token, expiresAt: expiresAt.toISOString() };
  };

  router.post('/auth/login', loginLimiter, (request, response, next) => {
    const { username, password } = request.body ?? {};
    if (typeof username !== 'string' || typeof password !== 'string') {
      return next(new AppError(400, '请输入账号和密码', 'INVALID_CREDENTIALS'));
    }

    const user = findUser.get(username.trim().toLowerCase());
    const passwordMatches = verifyPassword(
      password,
      user?.password_hash ?? DUMMY_PASSWORD_HASH
    ) && Boolean(user);
    if (!passwordMatches) {
      return next(new AppError(401, '账号或密码错误', 'INVALID_CREDENTIALS'));
    }

    const session = createLoginSession(user.id);

    return response.json({
      code: 200,
      message: '登录成功',
      data: {
        ...session,
        user: { id: user.id, username: user.username, isAdmin: Boolean(user.is_admin) },
        children: findChildren.all(user.id)
      }
    });
  });

  router.post('/auth/register', registrationLimiter, (request, response, next) => {
    try {
      const account = registerInvitedAccount(database, request.body ?? {});
      const session = createLoginSession(account.id);
      return response.status(201).json({
        code: 200,
        message: '注册成功',
        data: {
          ...session,
          user: { id: account.id, username: account.username, isAdmin: false },
          children: findChildren.all(account.id)
        }
      });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/auth/logout', requireAuth(database), (request, response) => {
    deleteSession.run(request.sessionTokenHash);
    return response.json({ code: 200, message: '已退出登录', data: null });
  });

  router.get('/auth/me', requireAuth(database), (request, response) => {
    return response.json({
      code: 200,
      message: 'ok',
      data: { user: request.user, children: findChildren.all(request.user.id) }
    });
  });

  router.get('/children', requireAuth(database), (request, response) => {
    return response.json({
      code: 200,
      message: 'ok',
      data: findChildren.all(request.user.id)
    });
  });

  return router;
}
