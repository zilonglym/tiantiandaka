import { request } from '../utils/request.js';

export function getAdminOverview() {
  return request({ url: '/admin/overview' });
}

export function createChild(name) {
  return request({ url: '/admin/children', method: 'POST', data: { name } });
}

export function createInvitation(childId) {
  return request({
    url: '/admin/invitations',
    method: 'POST',
    data: { childId, expiresInDays: 7 }
  });
}

export function grantChildAccess(userId, childId) {
  return request({
    url: `/admin/users/${userId}/children`,
    method: 'POST',
    data: { childId }
  });
}

export function revokeChildAccess(userId, childId) {
  return request({
    url: `/admin/users/${userId}/children/${childId}`,
    method: 'DELETE'
  });
}

export function resetMemberPassword(userId, password) {
  return request({
    url: `/admin/users/${userId}/password`,
    method: 'POST',
    data: { password }
  });
}
