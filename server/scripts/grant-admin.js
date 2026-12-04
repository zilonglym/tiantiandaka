import { getConfig } from '../src/config.js';
import { openDatabase } from '../src/database/database.js';

const username = process.env.APP_ADMIN_USERNAME?.trim().toLowerCase();
if (!username) {
  console.error('请设置 APP_ADMIN_USERNAME');
  process.exitCode = 1;
} else {
  const database = openDatabase(process.env.APP_DATABASE_PATH ?? getConfig().databasePath);
  try {
    const result = database.prepare(`
      UPDATE users SET is_admin = 1, updated_at = ?, version = version + 1
      WHERE username = ?
    `).run(new Date().toISOString(), username);
    if (result.changes !== 1) {
      throw new Error('账号不存在，请先创建账号后再授予管理员权限');
    }
    console.info(JSON.stringify({ event: 'admin_role_granted', username }));
  } catch (error) {
    console.error(error instanceof Error ? error.message : '设置管理员失败');
    process.exitCode = 1;
  } finally {
    database.close();
  }
}
