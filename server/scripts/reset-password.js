import { getConfig } from '../src/config.js';
import { hashPassword } from '../src/auth/credentials.js';
import { openDatabase } from '../src/database/database.js';

const username = (process.env.APP_RESET_USERNAME ?? '').trim().toLowerCase();
const password = process.env.APP_RESET_PASSWORD ?? '';

const USERNAME_PATTERN = /^[a-zA-Z0-9._-]{3,32}$/;

if (!USERNAME_PATTERN.test(username)) {
  console.error('请设置 APP_RESET_USERNAME（3-32 位字母、数字、点、下划线或连字符）');
  process.exitCode = 1;
} else if (password.length < 12 || password.length > 128) {
  console.error('请设置 APP_RESET_PASSWORD（12-128 位）');
  process.exitCode = 1;
} else {
  // In Docker APP_DATABASE_PATH is /data/db/app.sqlite; locally it resolves to <repo>/data/db.
  const databasePath = process.env.APP_DATABASE_PATH ?? getConfig().databasePath;
  let database;
  try {
    database = openDatabase(databasePath);
  } catch (error) {
    console.error(`无法打开数据库 ${databasePath}：${error instanceof Error ? error.message : '未知错误'}`);
    console.error('本地执行请确认已用 npm run dev:server 初始化过数据，或通过 APP_DATABASE_PATH 指定数据库文件。');
    process.exitCode = 1;
  }

  if (database) {
    try {
      const user = database.prepare('SELECT id, username FROM users WHERE username = ?').get(username);
      if (!user) {
        console.error(`账号不存在：${username}（当前数据库：${databasePath}）`);
        process.exitCode = 1;
      } else {
        const now = new Date().toISOString();
        const reset = database.transaction(() => {
          database.prepare(`
            UPDATE users SET password_hash = ?, updated_at = ?, version = version + 1 WHERE id = ?
          `).run(hashPassword(password), now, user.id);
          const removed = database.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id).changes;
          database.prepare(`
            INSERT INTO audit_log (child_id, actor_user_id, action, entity_type, entity_id, detail_json, created_at)
            VALUES (NULL, ?, 'user.password_reset', 'user', ?, '{}', ?)
          `).run(user.id, String(user.id), now);
          return removed;
        });
        const revokedSessions = reset();
        console.info(JSON.stringify({
          event: 'password_reset',
          username: user.username,
          database: databasePath,
          revokedSessions
        }));
      }
    } catch (error) {
      console.error(error instanceof Error ? error.message : '密码重置失败');
      process.exitCode = 1;
    } finally {
      database.close();
    }
  }
}
