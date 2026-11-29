import { downloadBinary, request, uploadFile } from '../utils/request.js';

/**
 * List attachments for a task, journal, sports record, or day.
 * @param {number} childId Child scope.
 * @param {{ownerType?: string, ownerId?: number|null, date?: string}} query Filter.
 * @returns {Promise<object[]>} Attachment metadata.
 */
export function listAttachments(childId, query) {
  return request({ url: `/children/${childId}/attachments`, query });
}

/**
 * Upload one attachment.
 * @param {number} childId Child scope.
 * @param {{filePath: string, ownerType: string, ownerId?: number|null, entryDate?: string|null, clientUuid: string}} options Upload options.
 * @returns {Promise<object>} Stored attachment.
 */
export function uploadAttachment(childId, { filePath, ownerType, ownerId, entryDate, clientUuid }) {
  const formData = { ownerType, clientUuid };
  if (ownerId !== undefined && ownerId !== null) {
    formData.ownerId = String(ownerId);
  }
  if (entryDate) {
    formData.entryDate = entryDate;
  }
  return uploadFile({
    url: `/children/${childId}/attachments`,
    filePath,
    formData
  });
}

/**
 * Delete an attachment.
 * @param {number} childId Child scope.
 * @param {number} attachmentId Attachment id.
 * @returns {Promise<null>} Empty result.
 */
export function deleteAttachment(childId, attachmentId) {
  return request({ url: `/children/${childId}/attachments/${attachmentId}`, method: 'DELETE' });
}

/**
 * Download raw attachment bytes for authenticated preview.
 * @param {number} childId Child scope.
 * @param {number} attachmentId Attachment id.
 * @returns {Promise<ArrayBuffer>} File bytes.
 */
export function fetchAttachmentBuffer(childId, attachmentId) {
  return downloadBinary({ url: `/children/${childId}/attachments/${attachmentId}/file` });
}
