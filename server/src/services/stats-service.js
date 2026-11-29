import { listDates } from '../lib/date.js';

const SUBJECT_LABELS = {
  chinese: '语文',
  math: '数学',
  english: '英语',
  science: '科学',
  handwriting: '练字',
  essay: '作文'
};

/**
 * Build daily trend series for the statistics page.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{childId: number, from: string, to: string}} options Range scope.
 * @returns {object} Series and totals in camelCase.
 */
export function getStats(database, { childId, from, to }) {
  const dates = listDates(from, to);

  const schoolRows = database.prepare(`
    SELECT task_date AS date, subject,
           SUM(COALESCE(duration_seconds, 0)) AS seconds,
           SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done,
           COUNT(*) AS total
    FROM daily_tasks
    WHERE child_id = ? AND task_date BETWEEN ? AND ? AND category = 'school'
    GROUP BY task_date, subject
  `).all(childId, from, to);

  const schoolByDate = new Map();
  for (const row of schoolRows) {
    const bucket = schoolByDate.get(row.date) ?? { seconds: 0, done: 0, total: 0, subjects: {} };
    bucket.seconds += row.seconds ?? 0;
    bucket.done += row.done;
    bucket.total += row.total;
    bucket.subjects[row.subject] = row.seconds ?? 0;
    schoolByDate.set(row.date, bucket);
  }

  const familyByDate = groupCompletion(database, { childId, from, to, category: 'family' });
  const englishByDate = groupCompletion(database, { childId, from, to, category: 'english' });

  const starRows = database.prepare(`
    SELECT entry_date AS date, SUM(delta) AS delta
    FROM star_ledger
    WHERE child_id = ? AND entry_date BETWEEN ? AND ?
    GROUP BY entry_date
  `).all(childId, from, to);
  const starByDate = new Map(starRows.map((row) => [row.date, row.delta]));

  const openingBalance = database.prepare(`
    SELECT COALESCE(SUM(delta), 0) AS balance FROM star_ledger
    WHERE child_id = ? AND entry_date < ?
  `).get(childId, from).balance;

  let runningBalance = openingBalance;
  const schoolDaily = [];
  const familyDaily = [];
  const englishDaily = [];
  const starDaily = [];
  const totals = {
    schoolSeconds: 0,
    schoolDone: 0,
    schoolTotal: 0,
    familyDone: 0,
    familyTotal: 0,
    englishDone: 0,
    englishTotal: 0,
    starDelta: 0,
    starBalance: 0,
    activeDays: 0
  };

  for (const date of dates) {
    const school = schoolByDate.get(date) ?? { seconds: 0, done: 0, total: 0, subjects: {} };
    schoolDaily.push({
      date,
      totalSeconds: school.seconds,
      done: school.done,
      total: school.total,
      subjects: school.subjects
    });
    totals.schoolSeconds += school.seconds;
    totals.schoolDone += school.done;
    totals.schoolTotal += school.total;

    const family = familyByDate.get(date) ?? { done: 0, total: 0 };
    familyDaily.push({ date, ...family, rate: rate(family.done, family.total) });
    totals.familyDone += family.done;
    totals.familyTotal += family.total;

    const english = englishByDate.get(date) ?? { done: 0, total: 0 };
    englishDaily.push({ date, ...english, rate: rate(english.done, english.total) });
    totals.englishDone += english.done;
    totals.englishTotal += english.total;

    const delta = starByDate.get(date) ?? 0;
    runningBalance += delta;
    starDaily.push({ date, delta, balance: runningBalance });
    totals.starDelta += delta;

    if (school.done + family.done + english.done > 0) {
      totals.activeDays += 1;
    }
  }

  totals.starBalance = runningBalance;
  totals.familyRate = rate(totals.familyDone, totals.familyTotal);
  totals.schoolRate = rate(totals.schoolDone, totals.schoolTotal);
  totals.englishRate = rate(totals.englishDone, totals.englishTotal);

  return {
    range: { from, to },
    subjects: SUBJECT_LABELS,
    schoolDaily,
    familyDaily,
    englishDaily,
    starDaily,
    totals
  };
}

function groupCompletion(database, { childId, from, to, category }) {
  const rows = database.prepare(`
    SELECT task_date AS date,
           SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done,
           COUNT(*) AS total
    FROM daily_tasks
    WHERE child_id = ? AND task_date BETWEEN ? AND ? AND category = ?
    GROUP BY task_date
  `).all(childId, from, to, category);

  return new Map(rows.map((row) => [row.date, { done: row.done, total: row.total }]));
}

function rate(done, total) {
  if (!total) {
    return 0;
  }
  return Math.round((done / total) * 1000) / 10;
}
