#!/usr/bin/env node
/**
 * 处理英语单词表里格式不正常的行（例如整行被当成一个单词，或混进了中文）。
 *
 * 用法：
 *   node server/scripts/fix-invalid-words.js              # 只预览会被删掉的行
 *   node server/scripts/fix-invalid-words.js --repair     # 先尝试按新规则重新拆解，拆不开的才删
 *   node server/scripts/fix-invalid-words.js --apply      # 直接删除
 *   CHILD_ID=2 node server/scripts/fix-invalid-words.js   # 只处理指定孩子
 */
import { getConfig } from '../src/config.js';
import { openDatabase } from '../src/database/database.js';
import { parseWordLine } from '../src/services/english-service.js';
import { syncWordQuizQuestions } from '../src/services/quiz-service.js';

const WORD_PATTERN = /^[A-Za-z][A-Za-z'’ .-]{0,59}$/;

const config = getConfig();
const repair = process.argv.includes('--repair');
const apply = repair || process.argv.includes('--apply');
const childFilter = process.env.CHILD_ID ? Number(process.env.CHILD_ID) : null;

const database = openDatabase(config.databasePath);
const rows = database.prepare(`
  SELECT * FROM english_words
  ${childFilter ? 'WHERE child_id = ?' : ''}
  ORDER BY child_id, id
`).all(...(childFilter ? [childFilter] : []));

const invalid = rows.filter((row) => !WORD_PATTERN.test(String(row.word ?? '').trim()));

console.info(JSON.stringify({
  event: 'invalid_word_scan',
  database: config.databasePath,
  total: rows.length,
  invalid: invalid.length,
  apply
}));

for (const row of invalid) {
  console.info(JSON.stringify({
    childId: row.child_id,
    id: row.id,
    word: row.word.slice(0, 80),
    meaning: row.meaning.slice(0, 40)
  }));
}

if (!invalid.length) {
  console.info('没有需要清理的单词。');
} else if (!apply) {
  console.info(`预览模式：--repair 重新拆解可修复的行，--apply 直接删除，共 ${invalid.length} 条。`);
} else {
  const remove = database.prepare('DELETE FROM english_words WHERE id = ?');
  const removeQuestion = database.prepare('DELETE FROM quiz_questions WHERE english_word_id = ?');
  const insert = database.prepare(`
    INSERT INTO english_words
      (child_id, word, meaning, example, example_translation, scope, status, wrong_count, learned_on,
       client_uuid, created_at, updated_at, version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `);
  const existingWords = new Map(
    database.prepare('SELECT id, child_id, word FROM english_words').all()
      .filter((row) => WORD_PATTERN.test(String(row.word ?? '').trim()))
      .map((row) => [`${row.child_id}:${row.word.toLowerCase()}`, row.id])
  );

  let repaired = 0;
  let removed = 0;
  const now = new Date().toISOString();
  const run = database.transaction(() => {
    for (const row of invalid) {
      const parsed = repair ? parseWordLine(String(row.word)) : null;
      if (parsed) {
        const key = `${row.child_id}:${parsed.word.toLowerCase()}`;
        if (!existingWords.has(key)) {
          insert.run(
            row.child_id,
            parsed.word,
            parsed.meaning.slice(0, 200),
            parsed.example.slice(0, 300),
            parsed.translation.slice(0, 300),
            row.scope,
            row.status,
            row.wrong_count,
            row.learned_on,
            `wordfix-${row.child_id}-${row.id}`,
            now,
            now
          );
          existingWords.set(key, row.id);
          repaired += 1;
        }
      }
      removeQuestion.run(row.id);
      remove.run(row.id);
      removed += 1;
    }
  });
  run();

  const children = [...new Set(invalid.map((row) => row.child_id))];
  for (const childId of children) {
    syncWordQuizQuestions(database, { childId });
  }

  console.info(JSON.stringify({ event: 'invalid_words_cleaned', removed, repaired, children }));
}

database.close();
