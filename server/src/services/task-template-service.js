/**
 * Default task templates seeded for every child on first use.
 * weekdayMask bits: bit0 = Monday ... bit6 = Sunday.
 */
export const DEFAULT_TASK_TEMPLATES = [
  { category: 'school', subject: 'chinese', title: '语文', defaultStars: 0, weekdayMask: 127, sortOrder: 10 },
  { category: 'school', subject: 'math', title: '数学', defaultStars: 0, weekdayMask: 127, sortOrder: 20 },
  { category: 'school', subject: 'english', title: '英语', defaultStars: 0, weekdayMask: 127, sortOrder: 30 },
  { category: 'school', subject: 'science', title: '科学', defaultStars: 0, weekdayMask: 127, sortOrder: 40 },
  { category: 'family', subject: 'chinese', title: '语文', defaultStars: 0, weekdayMask: 127, sortOrder: 110 },
  { category: 'family', subject: 'math', title: '数学', defaultStars: 0, weekdayMask: 127, sortOrder: 120 },
  { category: 'family', subject: 'english', title: '英语', defaultStars: 0, weekdayMask: 127, sortOrder: 130 },
  { category: 'family', subject: 'science', title: '科学', defaultStars: 0, weekdayMask: 127, sortOrder: 140 },
  { category: 'family', subject: 'handwriting', title: '练字一页', defaultStars: 0, weekdayMask: 127, sortOrder: 150 },
  { category: 'family', subject: 'essay', title: '作文专项', defaultStars: 0, weekdayMask: 96, sortOrder: 160 },
  { category: 'english', subject: 'morning_reading', title: '早读', defaultStars: 1, weekdayMask: 127, sortOrder: 210 },
  { category: 'english', subject: 'english_class', title: '英语课', defaultStars: 1, weekdayMask: 31, sortOrder: 220 },
  { category: 'english', subject: 'picture_book', title: '绘本 5 本', defaultStars: 2, weekdayMask: 127, sortOrder: 230 }
];

/**
 * Seed the default task templates when a child has none yet.
 * Existing children created before MVP1 get templates lazily on first workspace load.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, userId?: number|null}} options Child scope.
 * @returns {number} Number of templates inserted.
 */
export function ensureDefaultTemplates(database, { childId, userId = null }) {
  const existing = database.prepare(
    'SELECT COUNT(*) AS count FROM task_templates WHERE child_id = ?'
  ).get(childId).count;
  if (existing > 0) {
    return 0;
  }

  const now = new Date().toISOString();
  const insert = database.prepare(`
    INSERT INTO task_templates
      (child_id, category, subject, title, default_stars, weekday_mask, sort_order, active,
       created_by, created_at, updated_at, version)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 1)
  `);

  const seed = database.transaction(() => {
    for (const template of DEFAULT_TASK_TEMPLATES) {
      insert.run(
        childId,
        template.category,
        template.subject,
        template.title,
        template.defaultStars,
        template.weekdayMask,
        template.sortOrder,
        userId,
        now,
        now
      );
    }
    return DEFAULT_TASK_TEMPLATES.length;
  });

  return seed();
}

/**
 * List active templates for a child.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {number} childId Child scope.
 * @returns {object[]} Template rows ordered by category and sort order.
 */
export function listTemplates(database, childId) {
  return database.prepare(`
    SELECT * FROM task_templates
    WHERE child_id = ? AND active = 1
    ORDER BY sort_order, id
  `).all(childId);
}
