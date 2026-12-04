import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import { AppError } from '../errors.js';
import { isDateString } from '../lib/date.js';
import { isStoredName, resolveStoredPath } from '../lib/storage.js';
import { writeAudit } from './audit-service.js';
import { MAX_DAILY_QUIZ_SIZE } from './review-service.js';
import { EXPORT_FORMAT_VERSION } from './export-service.js';

const CLIENT_UUID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
// v1 archives only carry MVP1 data; v2 adds the review loop tables.
const SUPPORTED_FORMAT_VERSIONS = new Set([1, EXPORT_FORMAT_VERSION]);

/**
 * Merge an exported archive into a child without overwriting existing records.
 * Records are matched by clientUuid, so re-importing the same archive adds nothing.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, userId?: number|null, uploadsPath: string, buffer: Buffer}} options Import payload.
 * @returns {Promise<object>} Import counts.
 */
export async function importArchive(database, { childId, userId = null, uploadsPath, buffer }) {
  if (!buffer?.length) {
    throw new AppError(400, '请选择要导入的 ZIP 文件', 'EMPTY_IMPORT');
  }

  let zip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new AppError(400, '文件不是有效的 ZIP 压缩包', 'INVALID_ARCHIVE');
  }

  const manifest = await readJson(zip, 'manifest.json');
  if (!SUPPORTED_FORMAT_VERSIONS.has(manifest?.formatVersion)) {
    throw new AppError(400, '导出文件版本不受支持', 'UNSUPPORTED_FORMAT');
  }
  const hasReviewData = manifest.formatVersion >= 2;

  const tasks = await readJson(zip, 'daily_tasks.json', []);
  const checkins = await readJson(zip, 'checkins.json', []);
  const ledger = await readJson(zip, 'star_ledger.json', []);
  const journals = await readJson(zip, 'journals.json', []);
  const sports = await readJson(zip, 'sports_records.json', []);
  const attachments = await readJson(zip, 'attachments.json', []);
  const knowledgePoints = hasReviewData ? await readJson(zip, 'knowledge_points.json', []) : [];
  const wrongQuestions = hasReviewData ? await readJson(zip, 'wrong_questions.json', []) : [];
  const reviewPlans = hasReviewData ? await readJson(zip, 'review_plans.json', []) : [];
  const reviewSettings = hasReviewData ? await readJson(zip, 'review_settings.json', null) : null;
  const quizQuestions = hasReviewData ? await readJson(zip, 'quiz_questions.json', []) : [];
  const quizAttempts = hasReviewData ? await readJson(zip, 'quiz_attempts.json', []) : [];
  const englishWords = hasReviewData ? await readJson(zip, 'english_words.json', []) : [];
  const englishTemplates = hasReviewData ? await readJson(zip, 'english_week_templates.json', []) : [];
  const trainingCheckins = hasReviewData ? await readJson(zip, 'training_checkins.json', []) : [];
  const previewPlans = hasReviewData ? await readJson(zip, 'preview_plans.json', []) : [];

  for (const collection of [
    tasks, checkins, ledger, journals, sports, attachments, knowledgePoints, wrongQuestions,
    reviewPlans, quizQuestions, quizAttempts, englishWords, englishTemplates,
    trainingCheckins, previewPlans
  ]) {
    if (!Array.isArray(collection)) {
      throw new AppError(400, '导出文件结构不正确', 'INVALID_ARCHIVE');
    }
  }

  const now = new Date().toISOString();
  const counts = {
    tasks: 0,
    checkins: 0,
    stars: 0,
    journals: 0,
    sports: 0,
    attachments: 0,
    knowledgePoints: 0,
    wrongQuestions: 0,
    reviewPlans: 0,
    quizQuestions: 0,
    quizAttempts: 0,
    englishWords: 0,
    trainingCheckins: 0,
    previewPlans: 0,
    skipped: 0
  };

  const insertTask = database.prepare(`
    INSERT OR IGNORE INTO daily_tasks
      (child_id, task_date, category, subject, title, source, origin, client_uuid, status,
       planned_minutes, stars, stars_awarded, started_at, finished_at, duration_seconds, note,
       sort_order, created_by, created_at, updated_at, version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const importRows = database.transaction(() => {
    for (const task of tasks) {
      const result = insertTask.run(
        childId,
        requireDate(task.date, '任务日期'),
        requireCategory(task.category),
        requireShortText(task.subject, '学科', 40),
        requireShortText(task.title, '任务名称', 60),
        task.source === 'manual' ? 'manual' : 'template',
        requireOrigin(task.origin),
        requireUuid(task.clientUuid),
        task.status === 'done' ? 'done' : 'pending',
        optionalNumber(task.plannedMinutes),
        clampNumber(task.stars, 0, 100),
        clampNumber(task.starsAwarded, 0, 100),
        typeof task.startedAt === 'string' ? task.startedAt : null,
        typeof task.finishedAt === 'string' ? task.finishedAt : null,
        optionalNumber(task.durationSeconds),
        typeof task.note === 'string' ? task.note.slice(0, 2000) : '',
        clampNumber(task.sortOrder, 0, 100_000),
        userId,
        now,
        now,
        clampNumber(task.version, 1, 1_000_000, 1)
      );
      counts.tasks += result.changes;
      if (!result.changes) {
        counts.skipped += 1;
      }
    }

    const taskIdByUuid = new Map(
      database.prepare('SELECT id, client_uuid FROM daily_tasks WHERE child_id = ?')
        .all(childId)
        .map((row) => [row.client_uuid, row.id])
    );

    const insertCheckin = database.prepare(`
      INSERT OR IGNORE INTO checkins
        (child_id, daily_task_id, action, stars_delta, duration_seconds, note, client_uuid, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const checkin of checkins) {
      const taskId = taskIdByUuid.get(checkin.taskClientUuid);
      if (!taskId) {
        counts.skipped += 1;
        continue;
      }
      const result = insertCheckin.run(
        childId,
        taskId,
        checkin.action === 'uncheck' ? 'uncheck' : 'check',
        clampNumber(checkin.starsDelta, -100, 100),
        optionalNumber(checkin.durationSeconds),
        typeof checkin.note === 'string' ? checkin.note.slice(0, 2000) : null,
        requireUuid(checkin.clientUuid),
        userId,
        typeof checkin.createdAt === 'string' ? checkin.createdAt : now
      );
      counts.checkins += result.changes;
    }

    const insertLedger = database.prepare(`
      INSERT OR IGNORE INTO star_ledger
        (child_id, delta, reason, source_type, source_id, reversal_of, entry_date, client_uuid, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const ledgerIdByUuid = new Map(
      database.prepare('SELECT id, client_uuid FROM star_ledger WHERE child_id = ?')
        .all(childId)
        .map((row) => [row.client_uuid, row.id])
    );
    for (const entry of ledger) {
      const sourceTaskId = entry.sourceTaskClientUuid
        ? taskIdByUuid.get(entry.sourceTaskClientUuid) ?? null
        : null;
      const reversalOf = entry.reversalOfClientUuid
        ? ledgerIdByUuid.get(entry.reversalOfClientUuid) ?? null
        : null;
      const result = insertLedger.run(
        childId,
        clampNumber(entry.delta, -100, 100),
        requireShortText(entry.reason, '星账本原因', 120),
        requireShortText(entry.sourceType, '来源类型', 40),
        sourceTaskId,
        reversalOf,
        requireDate(entry.entryDate, '星账本日期'),
        requireUuid(entry.clientUuid),
        userId,
        typeof entry.createdAt === 'string' ? entry.createdAt : now
      );
      counts.stars += result.changes;
      if (result.changes) {
        const inserted = database.prepare('SELECT id FROM star_ledger WHERE child_id = ? AND client_uuid = ?')
          .get(childId, entry.clientUuid);
        ledgerIdByUuid.set(entry.clientUuid, inserted.id);
      }
    }

    const insertJournal = database.prepare(`
      INSERT OR IGNORE INTO journals
        (child_id, entry_date, content, client_uuid, created_by, created_at, updated_at, version)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const journal of journals) {
      const result = insertJournal.run(
        childId,
        requireDate(journal.date, '心得日期'),
        typeof journal.content === 'string' ? journal.content.slice(0, 5000) : '',
        requireUuid(journal.clientUuid),
        userId,
        typeof journal.createdAt === 'string' ? journal.createdAt : now,
        typeof journal.updatedAt === 'string' ? journal.updatedAt : now,
        clampNumber(journal.version, 1, 1_000_000, 1)
      );
      counts.journals += result.changes;
      if (!result.changes) {
        counts.skipped += 1;
      }
    }

    const insertSport = database.prepare(`
      INSERT OR IGNORE INTO sports_records
        (child_id, record_date, sport_type, duration_seconds, goals, coach_note, self_note,
         client_uuid, created_by, created_at, updated_at, version)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const record of sports) {
      const result = insertSport.run(
        childId,
        requireDate(record.date, '运动日期'),
        requireShortText(record.sportType ?? 'basketball', '运动类型', 40),
        clampNumber(record.durationSeconds, 0, 86_400),
        clampNumber(record.goals, 0, 10_000),
        typeof record.coachNote === 'string' ? record.coachNote.slice(0, 2000) : '',
        typeof record.selfNote === 'string' ? record.selfNote.slice(0, 2000) : '',
        requireUuid(record.clientUuid),
        userId,
        typeof record.createdAt === 'string' ? record.createdAt : now,
        typeof record.updatedAt === 'string' ? record.updatedAt : now,
        clampNumber(record.version, 1, 1_000_000, 1)
      );
      counts.sports += result.changes;
      if (!result.changes) {
        counts.skipped += 1;
      }
    }

    importReviewLoop(database, {
      childId,
      userId,
      now,
      counts,
      knowledgePoints,
      wrongQuestions,
      reviewPlans,
      reviewSettings,
      quizQuestions,
      quizAttempts,
      englishWords,
      englishTemplates,
      trainingCheckins,
      previewPlans
    });

    return { taskIdByUuid };
  });

  const { taskIdByUuid } = importRows();

  const journalIdByUuid = new Map(
    database.prepare('SELECT id, client_uuid FROM journals WHERE child_id = ?')
      .all(childId)
      .map((row) => [row.client_uuid, row.id])
  );
  const sportIdByUuid = new Map(
    database.prepare('SELECT id, client_uuid FROM sports_records WHERE child_id = ?')
      .all(childId)
      .map((row) => [row.client_uuid, row.id])
  );
  const wrongQuestionIdByUuid = new Map(
    database.prepare('SELECT id, client_uuid FROM wrong_questions WHERE child_id = ?')
      .all(childId)
      .map((row) => [row.client_uuid, row.id])
  );
  const trainingIdByUuid = new Map(
    database.prepare('SELECT id, client_uuid FROM training_checkins WHERE child_id = ?')
      .all(childId)
      .map((row) => [row.client_uuid, row.id])
  );

  for (const attachment of attachments) {
    let ownerId = null;
    if (attachment.ownerType === 'daily_task') {
      ownerId = taskIdByUuid.get(attachment.ownerClientUuid) ?? null;
    } else if (attachment.ownerType === 'journal') {
      ownerId = journalIdByUuid.get(attachment.ownerClientUuid) ?? null;
    } else if (attachment.ownerType === 'sports_record') {
      ownerId = sportIdByUuid.get(attachment.ownerClientUuid) ?? null;
    } else if (attachment.ownerType === 'wrong_question') {
      ownerId = wrongQuestionIdByUuid.get(attachment.ownerClientUuid) ?? null;
    } else if (attachment.ownerType === 'training_checkin') {
      ownerId = trainingIdByUuid.get(attachment.ownerClientUuid) ?? null;
    }

    if (attachment.ownerType !== 'day' && !ownerId) {
      counts.skipped += 1;
      continue;
    }

    const sourceName = String(attachment.storedName ?? '');
    if (!isStoredName(sourceName)) {
      counts.skipped += 1;
      continue;
    }

    const [ownerPrefix, month, fileName] = sourceName.split('/');
    const storedName = Number(ownerPrefix) === childId
      ? sourceName
      : `${childId}/${month}/${fileName}`;

    let fileEntry;
    try {
      fileEntry = zip.file(`attachments/${sourceName}`);
    } catch {
      fileEntry = null;
    }
    if (!fileEntry) {
      counts.skipped += 1;
      continue;
    }

    const targetPath = resolveStoredPath(uploadsPath, storedName);
    const content = await fileEntry.async('nodebuffer');
    await mkdir(path.dirname(targetPath), { recursive: true });
    try {
      await writeFile(targetPath, content, { flag: 'wx' });
    } catch (error) {
      if (error.code !== 'EEXIST') {
        throw error;
      }
    }

    const result = database.prepare(`
      INSERT OR IGNORE INTO attachments
        (child_id, owner_type, owner_id, entry_date, original_name, stored_name, mime_type,
         size_bytes, sha256, client_uuid, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      childId,
      requireOwnerType(attachment.ownerType),
      ownerId,
      typeof attachment.entryDate === 'string' ? attachment.entryDate : null,
      String(attachment.originalName ?? 'attachment').slice(0, 180),
      storedName,
      String(attachment.mimeType ?? 'application/octet-stream').slice(0, 100),
      clampNumber(attachment.sizeBytes, 0, 100 * 1024 * 1024),
      String(attachment.sha256 ?? '').slice(0, 64),
      requireUuid(attachment.clientUuid),
      userId,
      typeof attachment.createdAt === 'string' ? attachment.createdAt : now
    );
    counts.attachments += result.changes;
    if (!result.changes) {
      counts.skipped += 1;
    }
  }

  writeAudit(database, {
    childId,
    userId,
    action: 'data.imported',
    entityType: 'child',
    entityId: childId,
    detail: counts
  });

  return counts;
}

async function readJson(zip, name, fallback = null) {
  const file = zip.file(name);
  if (!file) {
    if (fallback !== null) {
      return fallback;
    }
    throw new AppError(400, '导出文件缺少 manifest.json', 'INVALID_ARCHIVE');
  }
  const text = await file.async('string');
  if (text.length > 20 * 1024 * 1024) {
    throw new AppError(400, '导出文件内容过大', 'INVALID_ARCHIVE');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new AppError(400, `导出文件 ${name} 格式不正确`, 'INVALID_ARCHIVE');
  }
}

function requireUuid(value) {
  if (typeof value !== 'string' || !CLIENT_UUID_PATTERN.test(value)) {
    throw new AppError(400, '导出文件包含不合法的记录标识', 'INVALID_ARCHIVE');
  }
  return value;
}

function requireDate(value, field) {
  if (!isDateString(value)) {
    throw new AppError(400, `导出文件包含不合法的${field}`, 'INVALID_ARCHIVE');
  }
  return value;
}

function requireShortText(value, field, maxLength) {
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength) {
    throw new AppError(400, `导出文件包含不合法的${field}`, 'INVALID_ARCHIVE');
  }
  return value.trim();
}

function requireCategory(value) {
  return ['school', 'family', 'english', 'extra'].includes(value) ? value : 'extra';
}

function requireOwnerType(value) {
  return ['daily_task', 'journal', 'sports_record', 'day', 'wrong_question', 'training_checkin']
    .includes(value) ? value : 'day';
}

function requireOrigin(value) {
  return ['self', 'preview', 'weekly'].includes(value) ? value : 'self';
}

function clampNumber(value, min, max, defaultValue = 0) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return defaultValue;
  }
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

function optionalNumber(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : null;
}

/**
 * Restore the MVP2 review-loop tables after the base MVP1 rows are in place.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, userId: number|null, now: string, counts: object, knowledgePoints: object[], wrongQuestions: object[], reviewPlans: object[], reviewSettings: object|null, quizQuestions: object[], quizAttempts: object[], englishWords: object[], englishTemplates: object[], trainingCheckins: object[], previewPlans: object[]}} options Import payload.
 * @returns {void}
 */
function importReviewLoop(database, {
  childId,
  userId,
  now,
  counts,
  knowledgePoints,
  wrongQuestions,
  reviewPlans,
  reviewSettings,
  quizQuestions,
  quizAttempts,
  englishWords,
  englishTemplates,
  trainingCheckins,
  previewPlans
}) {
  const insertKnowledge = database.prepare(`
    INSERT OR IGNORE INTO knowledge_points
      (child_id, subject, unit, title, content, mastery, status, first_learned_on, last_reviewed_on,
       client_uuid, created_by, created_at, updated_at, version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const point of knowledgePoints) {
    const result = insertKnowledge.run(
      childId,
      requireSubject(point.subject),
      optionalText(point.unit, 60),
      requireShortText(point.title, '知识点标题', 120),
      optionalText(point.content, 2000),
      clampNumber(point.mastery, 0, 5, 3),
      requireEnum(point.status, ['learning', 'mastered', 'archived'], 'learning'),
      requireDate(point.firstLearnedOn, '知识点首次学习日'),
      typeof point.lastReviewedOn === 'string' ? point.lastReviewedOn.slice(0, 30) : null,
      requireUuid(point.clientUuid),
      userId,
      typeof point.createdAt === 'string' ? point.createdAt : now,
      typeof point.updatedAt === 'string' ? point.updatedAt : now,
      clampNumber(point.version, 1, 1_000_000, 1)
    );
    counts.knowledgePoints += result.changes;
    if (!result.changes) {
      counts.skipped += 1;
    }
  }
  const knowledgeIdByUuid = new Map(
    database.prepare('SELECT id, client_uuid FROM knowledge_points WHERE child_id = ?')
      .all(childId)
      .map((row) => [row.client_uuid, row.id])
  );

  const insertWrongQuestion = database.prepare(`
    INSERT OR IGNORE INTO wrong_questions
      (child_id, knowledge_point_id, subject, question, answer, analysis, reason, status,
       mastery, wrong_count, last_wrong_on, client_uuid, created_by, created_at, updated_at, version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const item of wrongQuestions) {
    const knowledgePointId = item.knowledgePointClientUuid
      ? knowledgeIdByUuid.get(item.knowledgePointClientUuid) ?? null
      : null;
    const result = insertWrongQuestion.run(
      childId,
      knowledgePointId,
      requireSubject(item.subject),
      requireShortText(item.question, '题目', 2000),
      optionalText(item.answer, 2000),
      optionalText(item.analysis, 2000),
      optionalText(item.reason, 500),
      requireEnum(item.status, ['open', 'redoing', 'mastered'], 'open'),
      clampNumber(item.mastery, 0, 5, 2),
      clampNumber(item.wrongCount, 0, 100_000, 1),
      typeof item.lastWrongOn === 'string' ? item.lastWrongOn.slice(0, 10) : null,
      requireUuid(item.clientUuid),
      userId,
      typeof item.createdAt === 'string' ? item.createdAt : now,
      typeof item.updatedAt === 'string' ? item.updatedAt : now,
      clampNumber(item.version, 1, 1_000_000, 1)
    );
    counts.wrongQuestions += result.changes;
    if (!result.changes) {
      counts.skipped += 1;
    }
  }
  const wrongQuestionIdByUuid = new Map(
    database.prepare('SELECT id, client_uuid FROM wrong_questions WHERE child_id = ?')
      .all(childId)
      .map((row) => [row.client_uuid, row.id])
  );

  const insertReviewPlan = database.prepare(`
    INSERT OR IGNORE INTO review_plans
      (child_id, target_type, target_id, stage_index, interval_days, due_on, status, result,
       reviewed_at, client_uuid, created_by, created_at, updated_at, version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const plan of reviewPlans) {
    const targetType = plan.targetType === 'wrong_question' ? 'wrong_question' : 'knowledge_point';
    const targetId = targetType === 'knowledge_point'
      ? knowledgeIdByUuid.get(plan.targetClientUuid) ?? null
      : wrongQuestionIdByUuid.get(plan.targetClientUuid) ?? null;
    if (!targetId) {
      counts.skipped += 1;
      continue;
    }
    const result = insertReviewPlan.run(
      childId,
      targetType,
      targetId,
      clampNumber(plan.stageIndex, 0, 50, 0),
      clampNumber(plan.intervalDays, 1, 365, 1),
      requireDate(plan.dueOn, '复习到期日'),
      requireEnum(plan.status, ['pending', 'done', 'skipped'], 'pending'),
      plan.result === null || plan.result === undefined
        ? null
        : requireEnum(plan.result, ['recalled', 'partial', 'forgot'], 'partial'),
      typeof plan.reviewedAt === 'string' ? plan.reviewedAt.slice(0, 30) : null,
      requireUuid(plan.clientUuid),
      userId,
      typeof plan.createdAt === 'string' ? plan.createdAt : now,
      typeof plan.updatedAt === 'string' ? plan.updatedAt : now,
      clampNumber(plan.version, 1, 1_000_000, 1)
    );
    counts.reviewPlans += result.changes;
    if (!result.changes) {
      counts.skipped += 1;
    }
  }

  if (reviewSettings) {
    const existing = database.prepare('SELECT 1 AS found FROM review_settings WHERE child_id = ?').get(childId);
    if (!existing) {
      database.prepare(`
        INSERT INTO review_settings
          (child_id, knowledge_intervals, wrong_question_intervals, daily_quiz_size,
           english_new_per_day, english_review_per_day, created_by, created_at, updated_at, version)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
      `).run(
        childId,
        sanitizeIntervals(reviewSettings.knowledgeIntervals, '1,2,4,7,15'),
        sanitizeIntervals(reviewSettings.wrongQuestionIntervals, '1,2,4,7,15,30'),
        clampNumber(reviewSettings.dailyQuizSize, 1, MAX_DAILY_QUIZ_SIZE, 3),
        clampNumber(reviewSettings.englishNewPerDay, 0, 20, 3),
        clampNumber(reviewSettings.englishReviewPerDay, 0, 20, 2),
        userId,
        now,
        now
      );
    }
  }

  const insertWord = database.prepare(`
    INSERT OR IGNORE INTO english_words
      (child_id, word, pos, category_code, meaning, example, example_translation, scope, status, wrong_count, learned_on,
       client_uuid, created_by, created_at, updated_at, version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const word of englishWords) {
    const categoryCode = typeof word.categoryCode === 'string' ? word.categoryCode.trim() : '';
    if (categoryCode && !database.prepare(
      'SELECT 1 AS found FROM english_word_categories WHERE code = ? AND level = 2'
    ).get(categoryCode)) {
      throw new AppError(400, '备份中的单词分类不存在', 'INVALID_ARCHIVE');
    }
    const result = insertWord.run(
      childId,
      requireShortText(word.word, '单词', 60),
      typeof word.pos === 'string' ? word.pos.slice(0, 20) : (String(word.word ?? '').includes(' ') ? '词组' : ''),
      categoryCode || null,
      optionalText(word.meaning, 200),
      optionalText(word.example, 300),
      optionalText(word.exampleTranslation, 300),
      requireEnum(word.scope, ['school', 'extra'], 'extra'),
      requireEnum(word.status, ['new', 'learning', 'mastered'], 'new'),
      clampNumber(word.wrongCount, 0, 100_000, 0),
      typeof word.learnedOn === 'string' ? word.learnedOn.slice(0, 10) : null,
      requireUuid(word.clientUuid),
      userId,
      typeof word.createdAt === 'string' ? word.createdAt : now,
      typeof word.updatedAt === 'string' ? word.updatedAt : now,
      clampNumber(word.version, 1, 1_000_000, 1)
    );
    counts.englishWords += result.changes;
    if (!result.changes) {
      counts.skipped += 1;
    }
  }
  const wordIdByUuid = new Map(
    database.prepare('SELECT id, client_uuid FROM english_words WHERE child_id = ?')
      .all(childId)
      .map((row) => [row.client_uuid, row.id])
  );

  const insertQuestion = database.prepare(`
    INSERT OR IGNORE INTO quiz_questions
      (child_id, knowledge_point_id, english_word_id, source, subject, type, stem, options_json,
       answer, explanation, answered_count, wrong_count, last_wrong_on, active, client_uuid,
       created_by, created_at, updated_at, version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const question of quizQuestions) {
    const knowledgePointId = question.knowledgePointClientUuid
      ? knowledgeIdByUuid.get(question.knowledgePointClientUuid) ?? null
      : null;
    const type = question.type === 'fill' ? 'fill' : 'choice';
    const options = Array.isArray(question.options)
      ? question.options.map((option) => String(option).slice(0, 200)).slice(0, 6)
      : [];
    if (type === 'choice' && options.length < 2) {
      counts.skipped += 1;
      continue;
    }
    const englishWordId = question.wordClientUuid
      ? wordIdByUuid.get(question.wordClientUuid) ?? null
      : null;
    const source = englishWordId ? 'word' : 'manual';
    const result = insertQuestion.run(
      childId,
      knowledgePointId,
      englishWordId,
      source,
      requireSubject(question.subject),
      type,
      requireShortText(question.stem, '题干', 2000),
      JSON.stringify(options),
      requireShortText(question.answer, '答案', 200),
      optionalText(question.explanation, 2000),
      clampNumber(question.answeredCount, 0, 1_000_000, 0),
      clampNumber(question.wrongCount, 0, 1_000_000, 0),
      typeof question.lastWrongOn === 'string' ? question.lastWrongOn.slice(0, 10) : null,
      question.active === false ? 0 : 1,
      requireUuid(question.clientUuid),
      userId,
      typeof question.createdAt === 'string' ? question.createdAt : now,
      typeof question.updatedAt === 'string' ? question.updatedAt : now,
      clampNumber(question.version, 1, 1_000_000, 1)
    );
    counts.quizQuestions += result.changes;
    if (!result.changes) {
      counts.skipped += 1;
    }
  }
  const questionIdByUuid = new Map(
    database.prepare('SELECT id, client_uuid FROM quiz_questions WHERE child_id = ?')
      .all(childId)
      .map((row) => [row.client_uuid, row.id])
  );

  const insertAttempt = database.prepare(`
    INSERT OR IGNORE INTO quiz_attempts
      (child_id, question_id, quiz_date, round_id, answer, is_correct, client_uuid, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertQuizRound = database.prepare(`
    INSERT OR IGNORE INTO quiz_rounds (child_id, quiz_date, round_number, created_at)
    VALUES (?, ?, ?, ?)
  `);
  const selectQuizRound = database.prepare(`
    SELECT id FROM quiz_rounds WHERE child_id = ? AND quiz_date = ? AND round_number = ?
  `);
  for (const attempt of quizAttempts) {
    const questionId = questionIdByUuid.get(attempt.questionClientUuid);
    if (!questionId) {
      counts.skipped += 1;
      continue;
    }
    const quizDate = requireDate(attempt.quizDate, '抽检日期');
    const roundNumber = clampNumber(attempt.roundNumber, 1, 1_000_000, 1);
    insertQuizRound.run(
      childId,
      quizDate,
      roundNumber,
      typeof attempt.createdAt === 'string' ? attempt.createdAt : now
    );
    const round = selectQuizRound.get(childId, quizDate, roundNumber);
    const result = insertAttempt.run(
      childId,
      questionId,
      quizDate,
      round.id,
      optionalText(attempt.answer, 500),
      attempt.isCorrect ? 1 : 0,
      requireUuid(attempt.clientUuid),
      userId,
      typeof attempt.createdAt === 'string' ? attempt.createdAt : now
    );
    counts.quizAttempts += result.changes;
    if (!result.changes) {
      counts.skipped += 1;
    }
  }

  const insertTemplate = database.prepare(`
    INSERT OR IGNORE INTO english_week_templates
      (child_id, kind, weekday, title, main_task, method, minutes, created_by, created_at, updated_at, version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `);
  for (const template of englishTemplates) {
    insertTemplate.run(
      childId,
      requireEnum(template.kind, ['study', 'morning'], 'study'),
      clampNumber(template.weekday, 0, 6, 0),
      requireShortText(template.title, '模板标题', 80),
      optionalText(template.mainTask, 300),
      optionalText(template.method, 300),
      clampNumber(template.minutes, 0, 240, 0),
      userId,
      now,
      now
    );
  }

  const insertTraining = database.prepare(`
    INSERT OR IGNORE INTO training_checkins
      (child_id, checkin_date, teacher_content, note, client_uuid, created_by, created_at, updated_at, version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const checkin of trainingCheckins) {
    const result = insertTraining.run(
      childId,
      requireDate(checkin.date, '培训打卡日期'),
      optionalText(checkin.teacherContent, 2000),
      optionalText(checkin.note, 1000),
      requireUuid(checkin.clientUuid),
      userId,
      typeof checkin.createdAt === 'string' ? checkin.createdAt : now,
      typeof checkin.updatedAt === 'string' ? checkin.updatedAt : now,
      clampNumber(checkin.version, 1, 1_000_000, 1)
    );
    counts.trainingCheckins += result.changes;
    if (!result.changes) {
      counts.skipped += 1;
    }
  }

  const insertPreview = database.prepare(`
    INSERT OR IGNORE INTO preview_plans
      (child_id, subject, grade, textbook, unit, lesson, objectives, tasks_json, plan_date,
       status, client_uuid, created_by, created_at, updated_at, version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const plan of previewPlans) {
    const tasks = Array.isArray(plan.tasks)
      ? plan.tasks
        .map((task) => ({
          title: optionalText(task?.title, 80),
          minutes: clampNumber(task?.minutes, 1, 180, 10)
        }))
        .filter((task) => task.title)
        .slice(0, 12)
      : [];
    const result = insertPreview.run(
      childId,
      requireSubject(plan.subject),
      optionalText(plan.grade, 40),
      optionalText(plan.textbook, 40),
      optionalText(plan.unit, 60),
      requireShortText(plan.lesson, '课文/课次', 120),
      optionalText(plan.objectives, 1000),
      JSON.stringify(tasks),
      requireDate(plan.planDate, '预习计划日期'),
      requireEnum(plan.status, ['draft', 'applied'], 'draft'),
      requireUuid(plan.clientUuid),
      userId,
      typeof plan.createdAt === 'string' ? plan.createdAt : now,
      typeof plan.updatedAt === 'string' ? plan.updatedAt : now,
      clampNumber(plan.version, 1, 1_000_000, 1)
    );
    counts.previewPlans += result.changes;
    if (!result.changes) {
      counts.skipped += 1;
    }
  }
}

function optionalText(value, maxLength) {
  if (typeof value !== 'string') {
    return '';
  }
  return value.trim().slice(0, maxLength);
}

function requireSubject(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  return /^[a-z_]{2,24}$/.test(text) ? text : 'custom';
}

function requireEnum(value, allowed, defaultValue) {
  return allowed.includes(value) ? value : defaultValue;
}

function sanitizeIntervals(value, fallback) {
  const source = typeof value === 'string' ? value.split(',') : Array.isArray(value) ? value : [];
  const intervals = source
    .map((item) => Number(String(item).trim()))
    .filter((item) => Number.isInteger(item) && item >= 1 && item <= 365);
  if (!intervals.length) {
    return fallback;
  }
  return [...new Set(intervals)].sort((left, right) => left - right).slice(0, 12).join(',');
}
