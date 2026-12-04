import { Router } from 'express';
import { parseInteger } from '../lib/validation.js';
import {
  createManagedChild,
  createRegistrationInvite,
  getAdminOverview,
  grantChildAccess,
  resetMemberPassword,
  revokeChildAccess
} from '../auth/admin-service.js';

export function createAdminRouter(database) {
  const router = Router();

  router.get('/overview', (request, response) => {
    response.json({
      code: 200,
      message: 'ok',
      data: getAdminOverview(database, { adminId: request.user.id })
    });
  });

  router.post('/children', (request, response) => {
    const child = createManagedChild(database, {
      adminId: request.user.id,
      name: request.body?.name
    });
    response.status(201).json({ code: 200, message: '孩子档案已创建', data: child });
  });

  router.post('/invitations', (request, response) => {
    const invitation = createRegistrationInvite(database, {
      adminId: request.user.id,
      childId: parseInteger(request.body?.childId, { field: '孩子 ID', min: 1 }),
      expiresInDays: request.body?.expiresInDays ?? 7
    });
    response.status(201).json({ code: 200, message: '邀请码已生成', data: invitation });
  });

  router.post('/users/:userId/children', (request, response) => {
    const result = grantChildAccess(database, {
      adminId: request.user.id,
      targetUserId: parseInteger(request.params.userId, { field: '用户 ID', min: 1 }),
      childId: parseInteger(request.body?.childId, { field: '孩子 ID', min: 1 })
    });
    response.json({ code: 200, message: result.granted ? '授权已添加' : '该成员已有此授权', data: result });
  });

  router.delete('/users/:userId/children/:childId', (request, response) => {
    const result = revokeChildAccess(database, {
      adminId: request.user.id,
      targetUserId: parseInteger(request.params.userId, { field: '用户 ID', min: 1 }),
      childId: parseInteger(request.params.childId, { field: '孩子 ID', min: 1 })
    });
    response.json({ code: 200, message: result.revoked ? '授权已移除' : '成员没有此授权', data: result });
  });

  router.post('/users/:userId/password', (request, response) => {
    const result = resetMemberPassword(database, {
      adminId: request.user.id,
      targetUserId: parseInteger(request.params.userId, { field: '用户 ID', min: 1 }),
      password: request.body?.password
    });
    response.json({ code: 200, message: '密码已重置，原有登录会话已注销', data: result });
  });

  return router;
}
