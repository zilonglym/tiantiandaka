import { parseInteger, parseOptionalDate } from '../lib/validation.js';

/**
 * Append an immutable star ledger entry. Duplicate clientUuid returns the existing row.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, delta: number, reason: string, sourceType: string, sourceId?: number|null, reversalOf?: number|null, entryDate: string, clientUuid: string, userId?: number|null}} entry Ledger payload.
 * @returns {object} Stored ledger row.
 */
export function appendLedgerEntry(database, {
  childId,
  delta,
  reason,
  sourceType,
  sourceId = null,
  reversalOf = null,
  entryDate,
  clientUuid,
  userId = null
}) {
  database.prepare(`
    INSERT OR IGNORE INTO star_ledger
      (child_id, delta, reason, source_type, source_id, reversal_of, entry_date, client_uuid, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(childId, delta, reason, sourceType, sourceId, reversalOf, entryDate, clientUuid, userId, new Date().toISOString());

  return database.prepare('SELECT * FROM star_ledger WHERE child_id = ? AND client_uuid = ?')
    .get(childId, clientUuid);
}

/**
 * Current star balance for a child.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {number} childId Child scope.
 * @returns {number} Sum of all ledger deltas.
 */
export function getStarBalance(database, childId) {
  return database.prepare(
    'SELECT COALESCE(SUM(delta), 0) AS balance FROM star_ledger WHERE child_id = ?'
  ).get(childId).balance;
}

/**
 * List ledger entries, newest first.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, from?: string, to?: string, limit?: number}} options Query scope.
 * @returns {object[]} Ledger entries in camelCase.
 */
export function listLedger(database, { childId, from, to, limit }) {
  const effectiveFrom = parseOptionalDate(from, '开始日期') ?? '0000-01-01';
  const effectiveTo = parseOptionalDate(to, '结束日期') ?? '9999-12-31';
  const effectiveLimit = parseInteger(limit, { field: '数量', min: 1, max: 500, defaultValue: 100 });

  return database.prepare(`
    SELECT * FROM star_ledger
    WHERE child_id = ? AND entry_date BETWEEN ? AND ?
    ORDER BY id DESC
    LIMIT ?
  `).all(childId, effectiveFrom, effectiveTo, effectiveLimit).map((row) => ({
    id: row.id,
    delta: row.delta,
    reason: row.reason,
    sourceType: row.source_type,
    sourceId: row.source_id,
    reversalOf: row.reversal_of,
    date: row.entry_date,
    createdAt: row.created_at
  }));
}
