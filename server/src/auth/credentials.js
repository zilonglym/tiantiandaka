import {
  randomBytes,
  scryptSync,
  timingSafeEqual,
  createHash
} from 'node:crypto';

const KEY_LENGTH = 64;

/**
 * Hash a password using scrypt with a unique random salt.
 * @param {string} password Password to hash.
 * @returns {string} Encoded salt and password hash.
 */
export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, KEY_LENGTH).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

/**
 * Verify a password without leaking comparison timing.
 * @param {string} password Candidate password.
 * @param {string} passwordHash Stored encoded hash.
 * @returns {boolean} Whether the password matches.
 */
export function verifyPassword(password, passwordHash) {
  const [algorithm, salt, storedHash] = passwordHash.split('$');
  if (algorithm !== 'scrypt' || !salt || !storedHash) {
    return false;
  }

  const actualHash = scryptSync(password, salt, KEY_LENGTH);
  const expectedHash = Buffer.from(storedHash, 'hex');
  return expectedHash.length === actualHash.length && timingSafeEqual(actualHash, expectedHash);
}

/**
 * Generate a bearer token suitable for a client and a one-way database key.
 * @returns {{token: string, tokenHash: string}} Raw token and SHA-256 digest.
 */
export function createSessionToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: hashSessionToken(token) };
}

/**
 * Hash a bearer token before using it as a database lookup key.
 * @param {string} token Raw bearer token.
 * @returns {string} SHA-256 digest in hexadecimal.
 */
export function hashSessionToken(token) {
  return createHash('sha256').update(token).digest('hex');
}
