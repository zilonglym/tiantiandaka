import { AppError } from '../errors.js';
import { addDays, localDateString, weekdayIndex } from '../lib/date.js';
import {
  parseClientUuid,
  parseDate,
  parseInteger,
  parseOptionalDate,
  parseRequiredText,
  parseText
} from '../lib/validation.js';
import { writeAudit } from './audit-service.js';
import { syncWordQuizQuestion, syncWordQuizQuestions } from './quiz-service.js';
import { getReviewSettings } from './review-service.js';

const WORD_STATUSES = new Set(['new', 'learning', 'mastered']);
const WORD_SCOPES = new Set(['school', 'extra']);
const TEMPLATE_KINDS = new Set(['study', 'morning']);
const WEEKDAY_LABELS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

/**
 * Default weekly plan and morning reading templates from the family's English routine.
 * Weekday index: 0 = 周一 ... 6 = 周日.
 */
export const DEFAULT_ENGLISH_TEMPLATES = [
  {
    kind: 'study',
    weekday: 6,
    title: '课后轻复习 + 拆作业',
    mainTask: '回顾周六课：读课文 1 遍、整理本周默写词；把课外作业拆成 4 份',
    method: '周一到周四各完成一份，按页/题拆分后先写清每天做哪几页',
    minutes: 20
  },
  {
    kind: 'study',
    weekday: 0,
    title: '作业第 1 份 + 单词 + 预习',
    mainTask: '默写词 5 分钟（新 3 旧 2）；作业第 1 份 10 分钟；预习：听录音 2 遍',
    method: '跟读 1 遍、圈出不会的词',
    minutes: 25
  },
  {
    kind: 'study',
    weekday: 1,
    title: '作业第 2 份 + 单词 + 预习',
    mainTask: '单词 5 分钟（新 3 旧 2）；作业第 2 份 10 分钟；预习：读课文 1 遍',
    method: '标出不会读的句子，第二天上课重点听',
    minutes: 25
  },
  {
    kind: 'study',
    weekday: 2,
    title: '作业第 3 份 + 单词 + 预习',
    mainTask: '单词 5 分钟（新 3 旧 2）；作业第 3 份 10 分钟；预习：重点读单词和句型',
    method: '把本课重点句抄一遍再读两遍',
    minutes: 25
  },
  {
    kind: 'study',
    weekday: 3,
    title: '作业第 4 份 + 单词 + 预习',
    mainTask: '单词 5 分钟（新 3 旧 2）；作业第 4 份 10 分钟；预习：听音跟读',
    method: '试着口头回答课后问题',
    minutes: 25
  },
  {
    kind: 'study',
    weekday: 4,
    title: '查漏补缺 + 模拟默写',
    mainTask: '检查作业是否全部完成；模拟听写 10 分钟；错词再读 3 遍写 2 遍',
    method: '预习总复习 10 分钟，准备周六上课',
    minutes: 30
  },
  {
    kind: 'study',
    weekday: 5,
    title: '上课 + 课后记录',
    mainTask: '上午上课；下课后 5 分钟记录：老师强调什么、哪些词不会、作业是什么',
    method: '记录直接写成明天的复习素材',
    minutes: 5
  },
  {
    kind: 'morning',
    weekday: 0,
    title: '学校课文 + 新课单词',
    mainTask: '学校课本当前单元课文：听音跟读 1 遍 + 指读 1 遍 + 大声读 1 遍',
    method: '课外：周六新课单词听音跟读 2 遍，圈不会的词；单词新 3 旧 2 认读',
    minutes: 12
  },
  {
    kind: 'morning',
    weekday: 1,
    title: '学校句型 + 新课课文',
    mainTask: '学校课本当前单元句型：跟读 1 遍 + 替换练习读 2 句',
    method: '课外：周六新课课文听 1 遍 + 跟读 1 遍；单词新 3 旧 2 认读',
    minutes: 12
  },
  {
    kind: 'morning',
    weekday: 2,
    title: '学校单词表 + 新课重点句',
    mainTask: '学校课本当前单元单词表/重点句：指读 2 遍',
    method: '课外：新课重点句跟读 2 遍，标不会读的句子；单词新 3 旧 2 认读',
    minutes: 12
  },
  {
    kind: 'morning',
    weekday: 3,
    title: '学校课文背诵 + 新课整课',
    mainTask: '学校课本课文：大声读 2 遍，试着背 1 小段',
    method: '课外：新课整课听 1 遍 + 跟读 1 遍；单词新 3 旧 2 认读',
    minutes: 12
  },
  {
    kind: 'morning',
    weekday: 4,
    title: '本周回顾 + 模拟默写准备',
    mainTask: '学校内容：课文读 1 遍 + 单词表读 1 遍',
    method: '课外：默写词 + 重点句读 2 遍；错词本读 2 遍，准备晚上模拟默写',
    minutes: 12
  },
  {
    kind: 'morning',
    weekday: 5,
    title: '上课日轻早读',
    mainTask: '学校课本读 1 遍即可',
    method: '上课前只看课外错词本和课文标题/重点句',
    minutes: 8
  },
  {
    kind: 'morning',
    weekday: 6,
    title: '轻预习 + 复习周六课',
    mainTask: '学校下周内容：听音 1 遍，不要求会读',
    method: '复习周六课外课：课文读 1 遍 + 单词读 1 遍；整理下周默写词读一遍',
    minutes: 10
  }
];

/**
 * Convert an english_words row into the API representation.
 * @param {object} row Raw database row.
 * @returns {object} Word in camelCase.
 */
export function toWordJson(row) {
  return {
    id: row.id,
    word: row.word,
    pos: row.pos ?? '',
    categoryCode: row.category_code ?? '',
    categoryName: row.category_name ?? '',
    meaning: row.meaning,
    example: row.example,
    exampleTranslation: row.example_translation,
    scope: row.scope,
    status: row.status,
    wrongCount: row.wrong_count,
    learnedOn: row.learned_on,
    clientUuid: row.client_uuid,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version
  };
}

export function listWordCategories(database) {
  return database.prepare(`
    SELECT category.code, category.name, category.parent_code,
           parent.name AS parent_name, category.level
    FROM english_word_categories AS category
    LEFT JOIN english_word_categories AS parent ON parent.code = category.parent_code
    ORDER BY category.level, category.sort_order
  `).all().map((row) => ({
    code: row.code,
    name: row.name,
    parentCode: row.parent_code,
    parentName: row.parent_name ?? '',
    level: row.level
  }));
}

function normalizeWordCategory(database, value) {
  const category = typeof value === 'string' ? value.trim() : '';
  if (!category) {
    return null;
  }
  const found = database.prepare(`
    SELECT code FROM english_word_categories
    WHERE level = 2 AND (code = ? OR name = ?)
  `).get(category, category);
  if (!found) {
    throw new AppError(400, '单词分类无效，请选择有效的二级分类', 'INVALID_WORD_CATEGORY');
  }
  return found.code;
}

/**
 * Seed the default English week templates for a child on first use.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, userId?: number|null}} options Child scope.
 * @returns {number} Inserted row count.
 */
export function ensureEnglishTemplates(database, { childId, userId = null }) {
  const existing = database.prepare(
    'SELECT COUNT(*) AS count FROM english_week_templates WHERE child_id = ?'
  ).get(childId).count;
  if (existing > 0) {
    return 0;
  }
  const now = new Date().toISOString();
  const insert = database.prepare(`
    INSERT INTO english_week_templates
      (child_id, kind, weekday, title, main_task, method, minutes, created_by, created_at, updated_at, version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `);
  const seed = database.transaction(() => {
    for (const template of DEFAULT_ENGLISH_TEMPLATES) {
      insert.run(
        childId,
        template.kind,
        template.weekday,
        template.title,
        template.mainTask,
        template.method,
        template.minutes,
        userId,
        now,
        now
      );
    }
    return DEFAULT_ENGLISH_TEMPLATES.length;
  });
  return seed();
}

/**
 * List the weekly plan / morning reading templates ordered by weekday.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, kind?: 'study'|'morning', userId?: number|null}} options Query scope.
 * @returns {object[]} Templates with weekday labels.
 */
export function listWeekTemplates(database, { childId, kind, userId = null }) {
  ensureEnglishTemplates(database, { childId, userId });
  let sql = 'SELECT * FROM english_week_templates WHERE child_id = ?';
  const params = [childId];
  if (kind) {
    sql += ' AND kind = ?';
    params.push(kind);
  }
  sql += ' ORDER BY kind, weekday';
  return database.prepare(sql).all(...params).map((row) => ({
    id: row.id,
    kind: row.kind,
    weekday: row.weekday,
    weekdayLabel: WEEKDAY_LABELS[row.weekday],
    title: row.title,
    mainTask: row.main_task,
    method: row.method,
    minutes: row.minutes,
    version: row.version
  }));
}

/**
 * Update one week template row.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, templateId: number, patch: object, userId?: number|null}} options Update payload.
 * @returns {object} Updated template.
 */
export function updateWeekTemplate(database, { childId, templateId, patch, userId = null }) {
  const existing = database.prepare(
    'SELECT * FROM english_week_templates WHERE id = ? AND child_id = ?'
  ).get(templateId, childId);
  if (!existing) {
    throw new AppError(404, '周计划模板不存在', 'ENGLISH_TEMPLATE_NOT_FOUND');
  }
  const title = patch?.title === undefined
    ? existing.title
    : parseRequiredText(patch.title, { field: '任务标题', maxLength: 80 });
  const mainTask = patch?.mainTask === undefined
    ? existing.main_task
    : parseText(patch.mainTask, { field: '主要任务', maxLength: 300 });
  const method = patch?.method === undefined
    ? existing.method
    : parseText(patch.method, { field: '具体做法', maxLength: 300 });
  const minutes = patch?.minutes === undefined
    ? existing.minutes
    : parseInteger(patch.minutes, { field: '用时（分钟）', min: 0, max: 240 });

  const now = new Date().toISOString();
  database.prepare(`
    UPDATE english_week_templates
    SET title = ?, main_task = ?, method = ?, minutes = ?, updated_at = ?, version = version + 1
    WHERE id = ? AND child_id = ?
  `).run(title, mainTask, method, minutes, now, templateId, childId);

  writeAudit(database, {
    childId,
    userId,
    action: 'english_template.updated',
    entityType: 'english_week_template',
    entityId: templateId
  });

  const row = database.prepare('SELECT * FROM english_week_templates WHERE id = ?').get(templateId);
  return {
    id: row.id,
    kind: row.kind,
    weekday: row.weekday,
    weekdayLabel: WEEKDAY_LABELS[row.weekday],
    title: row.title,
    mainTask: row.main_task,
    method: row.method,
    minutes: row.minutes,
    version: row.version
  };
}

/**
 * List words for a child, newest first.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, status?: string, scope?: string, query?: string}} options Filter scope.
 * @returns {object[]} Words.
 */
export function listWords(database, { childId, status, scope, query }) {
  let sql = `
    SELECT english_words.*, english_word_categories.name AS category_name
    FROM english_words
    LEFT JOIN english_word_categories ON english_word_categories.code = english_words.category_code
    WHERE english_words.child_id = ?
  `;
  const params = [childId];
  if (status) {
    sql += ' AND status = ?';
    params.push(status);
  }
  if (scope) {
    sql += ' AND scope = ?';
    params.push(scope);
  }
  if (query) {
    sql += ' AND (word LIKE ? OR meaning LIKE ?)';
    params.push(`%${query}%`, `%${query}%`);
  }
  sql += ' ORDER BY id DESC LIMIT 500';
  return database.prepare(sql).all(...params).map(toWordJson);
}

/**
 * Create one word.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {object} payload Create payload.
 * @returns {object} Created word.
 */
export function createWord(database, {
  childId,
  word,
  pos,
  categoryCode,
  category,
  meaning,
  example,
  exampleTranslation,
  scope,
  status,
  learnedOn,
  clientUuid,
  userId = null
}) {
  const cleanWord = parseRequiredText(word, { field: '单词', maxLength: 60 });
  const cleanPos = normalizeWordPos(pos, cleanWord);
  const cleanCategoryCode = normalizeWordCategory(database, categoryCode ?? category);
  const cleanMeaning = parseText(meaning, { field: '中文释义', maxLength: 200 });
  const cleanExample = parseText(example, { field: '例句', maxLength: 300 });
  const cleanTranslation = parseText(exampleTranslation, { field: '例句翻译', maxLength: 300 });
  const cleanScope = parseScope(scope);
  const cleanStatus = parseStatus(status, WORD_STATUSES, 'new');
  const learnedOnDate = parseOptionalDate(learnedOn, '学习日期');
  const key = parseClientUuid(clientUuid);

  const duplicate = database.prepare(
    `SELECT english_words.*, english_word_categories.name AS category_name
     FROM english_words
     LEFT JOIN english_word_categories ON english_word_categories.code = english_words.category_code
     WHERE english_words.child_id = ? AND english_words.client_uuid = ?`
  ).get(childId, key);
  if (duplicate) {
    return { word: toWordJson(duplicate), duplicate: true };
  }

  const now = new Date().toISOString();
  const result = database.prepare(`
    INSERT INTO english_words
    (child_id, word, pos, category_code, meaning, example, example_translation, scope, status, learned_on,
       client_uuid, created_by, created_at, updated_at, version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `).run(
    childId,
    cleanWord,
    cleanPos,
    cleanCategoryCode,
    cleanMeaning,
    cleanExample,
    cleanTranslation,
    cleanScope,
    cleanStatus,
    learnedOnDate,
    key,
    userId,
    now,
    now
  );

  writeAudit(database, {
    childId,
    userId,
    action: 'english_word.created',
    entityType: 'english_word',
    entityId: Number(result.lastInsertRowid),
    detail: { word: cleanWord, scope: cleanScope }
  });

  const createdId = Number(result.lastInsertRowid);
  syncWordQuizQuestions(database, { childId, userId });

  return {
    word: toWordJson(database.prepare(`
      SELECT english_words.*, english_word_categories.name AS category_name
      FROM english_words
      LEFT JOIN english_word_categories ON english_word_categories.code = english_words.category_code
      WHERE english_words.id = ?
    `).get(createdId)),
    duplicate: false
  };
}

const WORD_PATTERN = /^[A-Za-z][A-Za-z'’ .\-]{0,59}$/;
const WORD_SEPARATOR = /[,，、;；\t]/;
const CJK_PATTERN = /[\u4e00-\u9fa5]/;

function normalizeWordPos(pos, word) {
  const cleanPos = typeof pos === 'string' ? pos.trim().slice(0, 20) : '';
  if (cleanPos) {
    return cleanPos;
  }
  return /\s/.test(String(word).trim()) ? '词组' : '';
}

/**
 * Split one import line into word / pos / meaning / example / translation.
 *
 * 兼容半角逗号、全角逗号、顿号、分号与制表符；例句里含半角逗号时，
 * 把结尾连续的中文段落当作翻译，其余部分拼回例句。
 * @param {string} line Raw import line.
 * @returns {{word: string, meaning: string, example: string, translation: string}|null} Parsed row, or null when the line is unusable.
 */
export function parseWordLine(line) {
  const parts = line.split(WORD_SEPARATOR).map((part) => part.trim());
  const word = parts[0] ?? '';
  if (!WORD_PATTERN.test(word)) {
    return null;
  }
  const posPattern = /^(词组|名词|动词|形容词|副词|介词|代词|连词|冠词|数词|感叹词|noun|verb|adjective|adverb|preposition|pronoun|conjunction|determiner|interjection|num|phrase)$/i;
  const categoryCodeAtFour = parts[3] ?? '';
  if (/^C\d{2}-\d{2}$/i.test(categoryCodeAtFour)) {
    const exampleStart = posPattern.test(parts[2] ?? '') || !parts[2] ? 4 : 3;
    const hasTranslation = parts.length > exampleStart + 1;
    return {
      word,
      pos: normalizeWordPos(parts[2] ?? '', word),
      categoryCode: categoryCodeAtFour.toUpperCase(),
      meaning: parts[1] ?? '',
      example: parts.slice(exampleStart, hasTranslation ? -1 : undefined).join(','),
      translation: hasTranslation ? parts.at(-1) ?? '' : ''
    };
  }
  if (parts.length >= 5) {
    const posCandidate = parts[2];
    if (posPattern.test(posCandidate)) {
      return {
        word,
        pos: normalizeWordPos(posCandidate, word),
        meaning: parts[1] ?? '',
        example: parts.slice(3, -1).join(','),
        translation: parts.at(-1) ?? ''
      };
    }
    if (posPattern.test(parts.at(-1))) {
      return {
        word,
        pos: normalizeWordPos(parts.at(-1), word),
        meaning: parts[1] ?? '',
        example: parts.slice(2, -2).join(','),
        translation: parts.at(-2) ?? ''
      };
    }
    const rest = parts.slice(2);
    let translationParts = 0;
    while (
      translationParts < rest.length - 1
      && CJK_PATTERN.test(rest[rest.length - 1 - translationParts])
    ) {
      translationParts += 1;
    }
    const exampleParts = translationParts === 0 ? rest : rest.slice(0, rest.length - translationParts);
    const translation = translationParts === 0 ? '' : rest.slice(rest.length - translationParts).join('，');
    return {
      word,
      pos: normalizeWordPos('', word),
      meaning: parts[1] ?? '',
      example: exampleParts.join(','),
      translation
    };
  }
  if (parts.length <= 2) {
    return { word, pos: normalizeWordPos('', word), meaning: parts[1] ?? '', example: '', translation: '' };
  }

  const rest = parts.slice(2);
  let translationParts = 0;
  while (
    translationParts < rest.length - 1
    && CJK_PATTERN.test(rest[rest.length - 1 - translationParts])
  ) {
    translationParts += 1;
  }
  const exampleParts = translationParts === 0 ? rest : rest.slice(0, rest.length - translationParts);
  const translation = translationParts === 0 ? '' : rest.slice(rest.length - translationParts).join('，');

  return {
    word,
    pos: normalizeWordPos('', word),
    meaning: parts[1] ?? '',
    example: exampleParts.join(','),
    translation
  };
}

/** Accepted JSON key aliases so both camelCase and Chinese keys work. */
const WORD_JSON_FIELDS = {
  word: ['word', '单词'],
  pos: ['pos', 'partOfSpeech', '词性', '词性/词组'],
  categoryCode: ['categoryCode', 'category', '分类代码', '分类'],
  meaning: ['meaning', 'definition', '释义', '中文释义', '中文'],
  example: ['example', 'sentence', '例句'],
  exampleTranslation: ['exampleTranslation', 'example_translation', 'translation', '例句翻译', '翻译']
};
const MAX_IMPORT_WORDS = 200;

/**
 * Pick the first present key from an object.
 * @param {object} source Item object.
 * @param {string[]} keys Accepted keys.
 * @returns {string} Trimmed string value, or empty string.
 */
function pickJsonField(source, keys) {
  for (const key of keys) {
    const value = source[key];
    if (value === undefined || value === null) {
      continue;
    }
    if (typeof value === 'object') {
      throw new AppError(400, `字段 ${key} 必须是文本`, 'INVALID_WORD_JSON');
    }
    return String(value).trim();
  }
  return '';
}

/**
 * Parse the JSON import payload: an array of objects, or `{ "words": [...] }`.
 * 每个对象用独立字段承载 单词/释义/例句/例句翻译，逗号出现在任何字段里都不影响解析。
 * @param {string} rawText Raw JSON text.
 * @returns {{rows: object[], invalid: object[]}} Parsed rows and rejected items.
 */
export function parseWordsJson(rawText) {
  let payload;
  try {
    payload = JSON.parse(rawText);
  } catch {
    throw new AppError(400, 'JSON 格式不正确，请检查括号与引号', 'INVALID_WORD_JSON');
  }

  const items = Array.isArray(payload)
    ? payload
    : payload && Array.isArray(payload.words)
      ? payload.words
      : null;
  if (!items) {
    throw new AppError(400, 'JSON 需要一个数组，或 { "words": [...] } 结构', 'INVALID_WORD_JSON');
  }
  if (items.length > MAX_IMPORT_WORDS) {
    throw new AppError(400, `单次最多导入 ${MAX_IMPORT_WORDS} 个单词`, 'WORD_IMPORT_TOO_LARGE');
  }

  const rows = [];
  const invalid = [];
  items.forEach((item, index) => {
    const label = item && typeof item === 'object' ? item.word ?? item['单词'] : item;
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      invalid.push({ line: index + 1, text: String(label ?? '').slice(0, 80) });
      return;
    }
    const word = pickJsonField(item, WORD_JSON_FIELDS.word);
    if (!WORD_PATTERN.test(word)) {
      invalid.push({ line: index + 1, text: (word || JSON.stringify(item)).slice(0, 80) });
      return;
    }
    rows.push({
      word,
      pos: normalizeWordPos(pickJsonField(item, WORD_JSON_FIELDS.pos), word),
      categoryCode: pickJsonField(item, WORD_JSON_FIELDS.categoryCode),
      meaning: pickJsonField(item, WORD_JSON_FIELDS.meaning).slice(0, 200),
      example: pickJsonField(item, WORD_JSON_FIELDS.example).slice(0, 300),
      translation: pickJsonField(item, WORD_JSON_FIELDS.exampleTranslation).slice(0, 300),
      scope: item.scope ?? item['来源'] ?? null,
      status: item.status ?? item['状态'] ?? null
    });
  });

  return { rows, invalid };
}

/**
 * Parse the line-based import payload.
 * @param {string[]} lines Non-empty trimmed lines.
 * @returns {{rows: object[], invalid: object[]}} Parsed rows and rejected lines.
 */
function parseWordsLines(lines) {
  const rows = [];
  const invalid = [];
  lines.forEach((line, index) => {
    const parsed = parseWordLine(line);
    if (parsed) {
      rows.push(parsed);
    } else {
      invalid.push({ line: index + 1, text: line.slice(0, 80) });
    }
  });
  return { rows, invalid };
}

/**
 * Bulk import words, supporting two formats:
 *
 * - `lines`（默认）：一行一个单词，字段用逗号/制表符分隔；
 * - `json`：数组对象，每个字段独立，字段值里出现逗号也不会被拆错。
 *
 * 不传 format 时自动判断：文本以 `[` 或 `{` 开头按 JSON 处理。
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, text: string, format?: 'lines'|'json', scope?: string, status?: string, userId?: number|null}} options Import payload.
 * @returns {{created: number, skipped: number, invalid: number, format: string, words: object[], invalidLines: object[]}} Import summary.
 */
export function importWords(database, { childId, text, format, scope, status, userId = null }) {
  const rawText = parseRequiredText(text, { field: '导入内容', maxLength: 60000 });
  const cleanScope = parseScope(scope);
  const cleanStatus = parseStatus(status, WORD_STATUSES, 'new');

  const trimmed = rawText.trim();
  const resolvedFormat = format === 'json' || format === 'lines'
    ? format
    : trimmed.startsWith('[') || trimmed.startsWith('{') ? 'json' : 'lines';

  const lines = trimmed.split('\n').map((line) => line.trim()).filter(Boolean);
  if (resolvedFormat === 'lines' && lines.length > MAX_IMPORT_WORDS) {
    throw new AppError(400, `单次最多导入 ${MAX_IMPORT_WORDS} 个单词`, 'WORD_IMPORT_TOO_LARGE');
  }

  const parsed = resolvedFormat === 'json' ? parseWordsJson(trimmed) : parseWordsLines(lines);
  const rows = parsed.rows;
  const invalidLines = parsed.invalid;
  const preparedRows = rows.map((row) => ({
    ...row,
    categoryCode: normalizeWordCategory(database, row.categoryCode)
  }));

  const now = new Date().toISOString();
  const insert = database.prepare(`
    INSERT INTO english_words
      (child_id, word, pos, category_code, meaning, example, example_translation, scope, status,
       client_uuid, created_by, created_at, updated_at, version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `);
  const existing = new Set(
    database.prepare('SELECT word FROM english_words WHERE child_id = ?').all(childId)
      .map((row) => row.word.toLowerCase())
  );

  const created = [];
  let skipped = 0;
  const run = database.transaction(() => {
    preparedRows.forEach((row, index) => {
      const { word, meaning, example, translation, categoryCode } = row;
      if (existing.has(word.toLowerCase())) {
        skipped += 1;
        return;
      }
      const rowScope = row.scope === null || row.scope === undefined ? cleanScope : parseScope(row.scope);
      const rowStatus = row.status === null || row.status === undefined
        ? cleanStatus
        : parseStatus(row.status, WORD_STATUSES, cleanStatus);
      const clientUuid = `word-${childId}-${Date.now().toString(36)}-${index}`.slice(0, 64);
      insert.run(
        childId,
        word,
        normalizeWordPos(row.pos, word),
        categoryCode,
        meaning,
        example,
        translation,
        rowScope,
        rowStatus,
        clientUuid,
        userId,
        now,
        now
      );
      existing.add(word.toLowerCase());
      created.push(word);
    });
  });
  run();

  if (created.length) {
    syncWordQuizQuestions(database, { childId, userId });
  }

  writeAudit(database, {
    childId,
    userId,
    action: 'english_word.imported',
    entityType: 'english_word',
    detail: { created: created.length, skipped, scope: cleanScope, format: resolvedFormat }
  });

  return {
    created: created.length,
    skipped,
    invalid: invalidLines.length,
    format: resolvedFormat,
    words: created,
    invalidLines
  };
}

/**
 * Update a word, including mastery state.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, wordId: number, patch: object, userId?: number|null}} options Update payload.
 * @returns {object} Updated word.
 */
export function updateWord(database, { childId, wordId, patch, userId = null }) {
  const existing = database.prepare(
    'SELECT * FROM english_words WHERE id = ? AND child_id = ?'
  ).get(wordId, childId);
  if (!existing) {
    throw new AppError(404, '单词不存在', 'ENGLISH_WORD_NOT_FOUND');
  }
  const word = patch?.word === undefined
    ? existing.word
    : parseRequiredText(patch.word, { field: '单词', maxLength: 60 });
  const pos = patch?.pos === undefined
    ? existing.pos ?? ''
    : normalizeWordPos(patch.pos, word);
  const categoryCode = patch?.categoryCode === undefined && patch?.category === undefined
    ? existing.category_code ?? null
    : normalizeWordCategory(database, patch.categoryCode ?? patch.category);
  const meaning = patch?.meaning === undefined
    ? existing.meaning
    : parseText(patch.meaning, { field: '中文释义', maxLength: 200 });
  const example = patch?.example === undefined
    ? existing.example
    : parseText(patch.example, { field: '例句', maxLength: 300 });
  const translation = patch?.exampleTranslation === undefined
    ? existing.example_translation
    : parseText(patch.exampleTranslation, { field: '例句翻译', maxLength: 300 });
  const status = parseStatus(patch?.status, WORD_STATUSES, existing.status);
  const scope = patch?.scope === undefined ? existing.scope : parseScope(patch.scope);
  const wrongCount = patch?.markWrong ? existing.wrong_count + 1 : existing.wrong_count;
  const learnedOnDate = status !== 'new' && !existing.learned_on
    ? localDateString()
    : existing.learned_on;

  if (patch?.version !== undefined && patch.version !== existing.version) {
    throw new AppError(409, '单词已在其他设备更新，已为你载入最新内容', 'VERSION_CONFLICT', {
      word: toWordJson(existing)
    });
  }

  const now = new Date().toISOString();
  database.prepare(`
    UPDATE english_words
    SET word = ?, pos = ?, category_code = ?, meaning = ?, example = ?, example_translation = ?, scope = ?, status = ?,
        wrong_count = ?, learned_on = ?, updated_at = ?, version = version + 1
    WHERE id = ? AND child_id = ?
  `).run(
    word,
    pos,
    categoryCode,
    meaning,
    example,
    translation,
    scope,
    status,
    wrongCount,
    learnedOnDate,
    now,
    wordId,
    childId
  );

  writeAudit(database, {
    childId,
    userId,
    action: 'english_word.updated',
    entityType: 'english_word',
    entityId: wordId,
    detail: { status, wrongCount }
  });

  syncWordQuizQuestions(database, { childId, userId });

  return toWordJson(database.prepare(`
    SELECT english_words.*, english_word_categories.name AS category_name
    FROM english_words
    LEFT JOIN english_word_categories ON english_word_categories.code = english_words.category_code
    WHERE english_words.id = ?
  `).get(wordId));
}

/**
 * Delete a word.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, wordId: number, userId?: number|null}} options Delete scope.
 * @returns {null} Always null.
 */
export function deleteWord(database, { childId, wordId, userId = null }) {
  const result = database.prepare('DELETE FROM english_words WHERE id = ? AND child_id = ?')
    .run(wordId, childId);
  if (!result.changes) {
    throw new AppError(404, '单词不存在', 'ENGLISH_WORD_NOT_FOUND');
  }
  syncWordQuizQuestion(database, { childId, wordId, userId });

  writeAudit(database, {
    childId,
    userId,
    action: 'english_word.deleted',
    entityType: 'english_word',
    entityId: wordId
  });
  return null;
}

/**
 * Pick today's words with the new-N / review-M rule.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, date?: string, userId?: number|null}} options Query scope.
 * @returns {{date: string, newWords: object[], reviewWords: object[], quota: object}} Daily word list.
 */
export function getDailyWords(database, { childId, date, userId = null }) {
  const settings = getReviewSettings(database, { childId, userId });
  const targetDate = date ? parseDate(date, '日期') : localDateString();

  const newWords = database.prepare(`
    SELECT english_words.*, english_word_categories.name AS category_name
    FROM english_words
    LEFT JOIN english_word_categories ON english_word_categories.code = english_words.category_code
    WHERE english_words.child_id = ? AND english_words.status = 'new'
    ORDER BY english_words.id
    LIMIT ?
  `).all(childId, settings.englishNewPerDay).map(toWordJson);

  const reviewWords = database.prepare(`
    SELECT english_words.*, english_word_categories.name AS category_name
    FROM english_words
    LEFT JOIN english_word_categories ON english_word_categories.code = english_words.category_code
    WHERE english_words.child_id = ? AND english_words.status != 'new'
    ORDER BY english_words.wrong_count DESC, english_words.learned_on, english_words.id
    LIMIT ?
  `).all(childId, settings.englishReviewPerDay).map(toWordJson);

  return {
    date: targetDate,
    newWords,
    reviewWords,
    quota: {
      newPerDay: settings.englishNewPerDay,
      reviewPerDay: settings.englishReviewPerDay
    }
  };
}

/**
 * Generate the English tasks for the coming week from the study templates.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, startDate?: string, userId?: number|null}} options Generation scope.
 * @returns {{created: object[], skipped: number, from: string, to: string}} Generation summary.
 */
export function generateWeekTasks(database, { childId, startDate, userId = null }) {
  ensureEnglishTemplates(database, { childId, userId });
  const start = startDate ? parseDate(startDate, '开始日期') : localDateString();
  const templates = database.prepare(
    "SELECT * FROM english_week_templates WHERE child_id = ? AND kind = 'study' ORDER BY weekday"
  ).all(childId);
  if (!templates.length) {
    throw new AppError(400, '还没有英语周计划模板', 'ENGLISH_TEMPLATE_EMPTY');
  }

  const settings = getReviewSettings(database, { childId, userId });
  const wordPool = loadWordPool(database, childId);
  const now = new Date().toISOString();
  const insert = database.prepare(`
    INSERT INTO daily_tasks
      (child_id, task_date, category, subject, title, source, origin, client_uuid, status,
       planned_minutes, stars, note, sort_order, created_by, created_at, updated_at, version)
    VALUES (?, ?, 'english', 'weekly_plan', ?, 'manual', 'weekly', ?, 'pending', ?, 0, ?, 240, ?, ?, ?, 1)
  `);
  const created = [];
  let skipped = 0;

  const run = database.transaction(() => {
    for (let offset = 0; offset < 7; offset += 1) {
      const date = addDays(start, offset);
      const weekday = weekdayIndex(date);
      const template = templates.find((row) => row.weekday === weekday);
      if (!template) {
        continue;
      }
      const clientUuid = `enweek-${childId}-${date}`;
      const words = assignDayWords(wordPool, {
        offset,
        newPerDay: settings.englishNewPerDay,
        reviewPerDay: settings.englishReviewPerDay
      });
      const wordLine = formatWordLine(words);

      const existing = database.prepare(
        'SELECT id, note FROM daily_tasks WHERE child_id = ? AND client_uuid = ?'
      ).get(childId, clientUuid);
      if (existing) {
        // 早先生成的任务还没有单词清单时补写一次（备注里已写明「单词：」就不再动，避免覆盖手工修改）。
        if (wordLine && !existing.note.includes('单词：')) {
          database.prepare('UPDATE daily_tasks SET note = ?, updated_at = ?, version = version + 1 WHERE id = ?')
            .run([existing.note, wordLine].filter(Boolean).join(' · '), now, existing.id);
          skipped += 1;
          created.push({
            date,
            title: template.title,
            minutes: template.minutes,
            words: { new: words.newWords, review: words.reviewWords },
            refreshed: true
          });
          continue;
        }
        skipped += 1;
        continue;
      }
      const note = [template.main_task, template.method, wordLine]
        .filter(Boolean)
        .join(' · ');
      insert.run(
        childId,
        date,
        template.title,
        clientUuid,
        template.minutes,
        note,
        userId,
        now,
        now
      );
      created.push({
        date,
        title: template.title,
        minutes: template.minutes,
        words: { new: words.newWords, review: words.reviewWords }
      });
    }
  });
  run();

  writeAudit(database, {
    childId,
    userId,
    action: 'english_week.generated',
    entityType: 'daily_task',
    detail: { from: start, created: created.length, skipped }
  });

  return { created, skipped, from: start, to: addDays(start, 6) };
}

/**
 * Today's morning reading material assembled from the template, due reviews and words.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, date?: string, userId?: number|null}} options Query scope.
 * @returns {{date: string, weekdayLabel: string, items: object[], totalMinutes: number, words: object[]}} Reading plan.
 */
export function getMorningReading(database, { childId, date, userId = null }) {
  ensureEnglishTemplates(database, { childId, userId });
  const targetDate = date ? parseDate(date, '日期') : localDateString();
  const weekday = weekdayIndex(targetDate);
  const template = database.prepare(
    "SELECT * FROM english_week_templates WHERE child_id = ? AND kind = 'morning' AND weekday = ?"
  ).get(childId, weekday);
  const dailyWords = getDailyWords(database, { childId, date: targetDate, userId });

  const items = [];
  if (template) {
    items.push({
      kind: 'template',
      title: template.title,
      detail: template.main_task,
      method: template.method,
      minutes: template.minutes
    });
  }

  const dueKnowledge = database.prepare(`
    SELECT kp.title, kp.unit, kp.subject, kp.content
    FROM review_plans rp
    JOIN knowledge_points kp ON kp.id = rp.target_id AND kp.child_id = rp.child_id
    WHERE rp.child_id = ? AND rp.target_type = 'knowledge_point'
      AND rp.status = 'pending' AND rp.due_on <= ?
    ORDER BY rp.due_on
    LIMIT 3
  `).all(childId, targetDate);

  for (const point of dueKnowledge) {
    items.push({
      kind: 'knowledge',
      title: point.title,
      detail: [point.unit, point.content].filter(Boolean).join(' · ') || '朗读一遍并复述要点',
      method: '闭眼回忆一次，讲给家长听',
      minutes: 3
    });
  }

  const wordCount = dailyWords.newWords.length + dailyWords.reviewWords.length;
  if (wordCount) {
    items.push({
      kind: 'words',
      title: `单词新 ${dailyWords.newWords.length} + 旧 ${dailyWords.reviewWords.length}`,
      detail: [...dailyWords.newWords, ...dailyWords.reviewWords].map((word) => word.word).join(' / '),
      method: '先认读 2 遍，再遮住中文说意思',
      minutes: 2
    });
  }

  const totalMinutes = items.reduce((sum, item) => sum + item.minutes, 0);

  return {
    date: targetDate,
    weekdayLabel: WEEKDAY_LABELS[weekday],
    items,
    totalMinutes,
    words: [...dailyWords.newWords, ...dailyWords.reviewWords]
  };
}

function parseScope(value) {
  if (value === undefined || value === null || value === '') {
    return 'extra';
  }
  if (typeof value !== 'string' || !WORD_SCOPES.has(value)) {
    throw new AppError(400, '单词来源须为 school 或 extra', 'INVALID_WORD_SCOPE');
  }
  return value;
}

function parseStatus(value, allowed, defaultValue) {
  if (value === undefined || value === null || value === '') {
    return defaultValue;
  }
  if (typeof value !== 'string' || !allowed.has(value)) {
    throw new AppError(400, `状态须为 ${[...allowed].join(' / ')}`, 'INVALID_STATUS');
  }
  return value;
}

/**
 * Load the words used to fill each generated English task.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {number} childId Child scope.
 * @returns {{newWords: object[], reviewWords: object[]}} Ordered word pools.
 */
function loadWordPool(database, childId) {
  const newWords = database.prepare(`
    SELECT id, word, meaning FROM english_words
    WHERE child_id = ? AND status = 'new'
    ORDER BY id
  `).all(childId);
  const reviewWords = database.prepare(`
    SELECT id, word, meaning FROM english_words
    WHERE child_id = ? AND status != 'new' AND status != 'mastered'
    ORDER BY wrong_count DESC, learned_on, id
  `).all(childId);
  return { newWords, reviewWords };
}

/**
 * Pick the words for one day of the generated week.
 * New words are consumed in order without repeats; review words cycle when the pool is small.
 * @param {{newWords: object[], reviewWords: object[]}} pool Word pools.
 * @param {{offset: number, newPerDay: number, reviewPerDay: number}} options Day position and quotas.
 * @returns {{newWords: object[], reviewWords: object[]}} Words for that day.
 */
function assignDayWords(pool, { offset, newPerDay, reviewPerDay }) {
  const startNew = offset * newPerDay;
  const todaysNew = pool.newWords.slice(startNew, startNew + newPerDay);

  const todaysReview = [];
  const poolSize = pool.reviewWords.length;
  const quota = Math.min(reviewPerDay, poolSize);
  for (let index = 0; index < quota; index += 1) {
    const word = pool.reviewWords[(offset * reviewPerDay + index) % poolSize];
    if (word) {
      todaysReview.push(word);
    }
  }

  return { newWords: todaysNew, reviewWords: todaysReview };
}

/**
 * Turn the day's words into the sentence stored on the task note.
 * @param {{newWords: object[], reviewWords: object[]}} words Day words.
 * @returns {string} Note fragment such as `单词：新 apple/banana；旧 dog`.
 */
function formatWordLine({ newWords, reviewWords }) {
  const parts = [];
  if (newWords.length) {
    parts.push(`新 ${newWords.map((word) => word.word).join('/')}`);
  }
  if (reviewWords.length) {
    parts.push(`旧 ${reviewWords.map((word) => word.word).join('/')}`);
  }
  return parts.length ? `单词：${parts.join('；')}` : '';
}
