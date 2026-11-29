const API_BASE_URL = '/api';
const TOKEN_KEY = 'auth-token';
const CHILD_KEY = 'active-child-id';

export class ApiError extends Error {
  /**
   * Create a normalized API error.
   * @param {string} message Safe user-facing message.
   * @param {{status?: number, code?: string|null, data?: object|null}} [meta] Error metadata.
   */
  constructor(message, { status = 0, code = null, data = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

/**
 * Read the stored bearer token.
 * @returns {string} Token or empty string.
 */
export function getToken() {
  return uni.getStorageSync(TOKEN_KEY) || '';
}

/**
 * Persist a bearer token for subsequent requests.
 * @param {string} token Session token.
 * @returns {void}
 */
export function setToken(token) {
  uni.setStorageSync(TOKEN_KEY, token);
}

/**
 * Clear the local session and active child selection.
 * @returns {void}
 */
export function clearSession() {
  uni.removeStorageSync(TOKEN_KEY);
  uni.removeStorageSync(CHILD_KEY);
}

/**
 * Active child id chosen by the user.
 * @returns {number|null} Child id or null.
 */
export function getActiveChildId() {
  const value = uni.getStorageSync(CHILD_KEY);
  return value ? Number(value) : null;
}

/**
 * Remember the active child across pages.
 * @param {number} childId Child id.
 * @returns {void}
 */
export function setActiveChildId(childId) {
  uni.setStorageSync(CHILD_KEY, childId);
}

function handleUnauthorized() {
  clearSession();
  uni.reLaunch({ url: '/pages/login/index' });
}

function buildQuery(query) {
  if (!query) {
    return '';
  }
  const parts = Object.entries(query)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  return parts.length ? `?${parts.join('&')}` : '';
}

function authHeader({ json = true } = {}) {
  const header = {};
  if (json) {
    header['Content-Type'] = 'application/json';
  }
  const token = getToken();
  if (token) {
    header.Authorization = `Bearer ${token}`;
  }
  return header;
}

/**
 * Send a JSON request to the API and unwrap the standard envelope.
 * @param {{url: string, method?: string, data?: object, query?: object}} options Request options.
 * @returns {Promise<any>} Response data.
 */
export function request({ url, method = 'GET', data, query }) {
  return new Promise((resolve, reject) => {
    uni.request({
      url: `${API_BASE_URL}${url}${buildQuery(query)}`,
      method,
      data,
      header: authHeader(),
      success(response) {
        const body = response.data;
        if (response.statusCode >= 200 && response.statusCode < 300 && body?.code === 200) {
          resolve(body.data);
          return;
        }
        if (response.statusCode === 401) {
          handleUnauthorized();
        }
        reject(new ApiError(body?.message ?? '请求失败，请稍后重试', {
          status: response.statusCode,
          code: body?.code ?? null,
          data: body?.data ?? null
        }));
      },
      fail(error) {
        const timeout = typeof error?.errMsg === 'string' && error.errMsg.includes('timeout');
        reject(new ApiError(timeout ? '请求超时，请检查网络' : '网络连接失败，请检查局域网连接', {
          code: 'NETWORK_ERROR'
        }));
      }
    });
  });
}

/**
 * Upload a single file with the session token.
 * @param {{url: string, filePath: string, name?: string, formData?: object}} options Upload options.
 * @returns {Promise<any>} Uploaded record.
 */
export function uploadFile({ url, filePath, name = 'file', formData = {} }) {
  return new Promise((resolve, reject) => {
    uni.uploadFile({
      url: `${API_BASE_URL}${url}`,
      filePath,
      name,
      formData,
      // Do not set Content-Type here: the platform must add the multipart boundary.
      header: authHeader({ json: false }),
      success(response) {
        let body = null;
        try {
          body = typeof response.data === 'string' ? JSON.parse(response.data) : response.data;
        } catch {
          body = null;
        }
        if (response.statusCode >= 200 && response.statusCode < 300 && body?.code === 200) {
          resolve(body.data);
          return;
        }
        if (response.statusCode === 401) {
          handleUnauthorized();
        }
        reject(new ApiError(body?.message ?? '上传失败，请重试', {
          status: response.statusCode,
          code: body?.code ?? null
        }));
      },
      fail() {
        reject(new ApiError('上传失败，请检查网络', { code: 'NETWORK_ERROR' }));
      }
    });
  });
}

/**
 * Download a binary API response.
 * @param {{url: string, query?: object}} options Download options.
 * @returns {Promise<ArrayBuffer>} Response bytes.
 */
export function downloadBinary({ url, query }) {
  return new Promise((resolve, reject) => {
    // #ifdef H5
    const xhr = new XMLHttpRequest();
    xhr.open('GET', `${API_BASE_URL}${url}${buildQuery(query)}`);
    xhr.responseType = 'arraybuffer';
    const token = getToken();
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(xhr.response);
        return;
      }
      if (xhr.status === 401) {
        handleUnauthorized();
      }
      let message = '下载失败，请重试';
      try {
        const text = new TextDecoder('utf-8').decode(new Uint8Array(xhr.response));
        message = JSON.parse(text)?.message ?? message;
      } catch {
        // Keep the default message when the body is not JSON.
      }
      reject(new ApiError(message, { status: xhr.status }));
    };
    xhr.onerror = () => reject(new ApiError('网络连接失败', { code: 'NETWORK_ERROR' }));
    xhr.send();
    // #endif
    // #ifndef H5
    reject(new ApiError('请在浏览器中使用导出功能'));
    // #endif
  });
}

/**
 * Trigger a browser download for binary content (H5 only).
 * @param {ArrayBuffer} buffer File content.
 * @param {string} fileName Suggested file name.
 * @param {string} [mimeType] Content type.
 * @returns {void}
 */
export function saveBinaryAsFile(buffer, fileName, mimeType = 'application/octet-stream') {
  // #ifdef H5
  const blob = new Blob([buffer], { type: mimeType });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(objectUrl);
  // #endif
}

/**
 * Create a temporary object URL for authenticated content (H5 only).
 * @param {ArrayBuffer} buffer Content bytes.
 * @param {string} mimeType Content type.
 * @returns {string} Object URL to revoke after use.
 */
export function createObjectUrl(buffer, mimeType) {
  // #ifdef H5
  return URL.createObjectURL(new Blob([buffer], { type: mimeType }));
  // #endif
  // #ifndef H5
  return '';
  // #endif
}

/**
 * Release a previously created object URL (H5 only).
 * @param {string} objectUrl URL to revoke.
 * @returns {void}
 */
export function revokeObjectUrl(objectUrl) {
  // #ifdef H5
  if (objectUrl) {
    URL.revokeObjectURL(objectUrl);
  }
  // #endif
}
