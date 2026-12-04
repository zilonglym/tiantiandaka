import { request } from '../utils/request.js';

/**
 * Authenticate an account and return its session and child scope.
 * @param {{username: string, password: string}} credentials Login credentials.
 * @returns {Promise<{token: string, expiresAt: string, user: object, children: object[]}>} Session details.
 */
export function login(credentials) {
  return request({ url: '/auth/login', method: 'POST', data: credentials });
}

/**
 * Register a family account with an administrator-issued invitation.
 * @param {{username: string, password: string, inviteCode: string}} registration Details.
 * @returns {Promise<{token: string, user: object, children: object[]}>} New session.
 */
export function register(registration) {
  return request({ url: '/auth/register', method: 'POST', data: registration });
}

/**
 * Fetch the current user and only their authorized children.
 * @returns {Promise<{user: object, children: object[]}>} Current account scope.
 */
export function getCurrentUser() {
  return request({ url: '/auth/me' });
}

/**
 * Revoke the current server-side session.
 * @returns {Promise<null>} Empty response.
 */
export function logout() {
  return request({ url: '/auth/logout', method: 'POST' });
}
