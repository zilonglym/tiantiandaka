/**
 * Append an audit record for a child-scoped action.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, userId?: number|null, action: string, entityType: string, entityId?: number|string|null, detail?: object}} entry Audit payload.
 * @returns {void}
 */
export function writeAudit(database, { childId, userId = null, action, entityType, entityId = null, detail = {} }) {
  database.prepare(`
    INSERT INTO audit_log (child_id, actor_user_id, action, entity_type, entity_id, detail_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    childId,
    userId,
    action,
    entityType,
    entityId === null ? null : String(entityId),
    JSON.stringify(detail),
    new Date().toISOString()
  );
}
