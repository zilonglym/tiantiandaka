UPDATE task_templates
SET default_stars = 1
WHERE category = 'family';

UPDATE daily_tasks
SET stars = 1,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
    version = version + 1
WHERE category = 'family'
  AND stars = 0;

INSERT OR IGNORE INTO star_ledger
  (child_id, delta, reason, source_type, source_id, entry_date, client_uuid, created_by, created_at)
SELECT task.child_id,
       1,
       task.title || ' 完成',
       'daily_task',
       task.id,
       task.task_date,
       'star-family-migration-010-' || task.id,
       COALESCE(latest_check.created_by, task.created_by),
       COALESCE(task.finished_at, latest_check.created_at, task.updated_at)
FROM daily_tasks AS task
LEFT JOIN checkins AS latest_check
  ON latest_check.id = (
    SELECT checkin.id
    FROM checkins AS checkin
    WHERE checkin.daily_task_id = task.id
      AND checkin.action = 'check'
    ORDER BY checkin.created_at DESC, checkin.id DESC
    LIMIT 1
  )
WHERE task.category = 'family'
  AND task.status = 'done'
  AND task.stars_awarded = 0;

UPDATE checkins
SET stars_delta = 1
WHERE id IN (
  SELECT latest_check.id
  FROM daily_tasks AS task
  JOIN checkins AS latest_check
    ON latest_check.id = (
      SELECT checkin.id
      FROM checkins AS checkin
      WHERE checkin.daily_task_id = task.id
        AND checkin.action = 'check'
      ORDER BY checkin.created_at DESC, checkin.id DESC
      LIMIT 1
    )
  WHERE task.category = 'family'
    AND task.status = 'done'
    AND task.stars_awarded = 0
);

UPDATE daily_tasks
SET stars_awarded = 1,
    stars_ledger_id = (
      SELECT ledger.id
      FROM star_ledger AS ledger
      WHERE ledger.child_id = daily_tasks.child_id
        AND ledger.client_uuid = 'star-family-migration-010-' || daily_tasks.id
    ),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
    version = version + 1
WHERE category = 'family'
  AND status = 'done'
  AND stars_awarded = 0;
