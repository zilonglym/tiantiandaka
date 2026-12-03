import { getConfig } from '../src/config.js';
import { createAccount } from '../src/auth/account-service.js';
import { openDatabase } from '../src/database/database.js';

const username = process.env.APP_BOOTSTRAP_USERNAME;
const password = process.env.APP_BOOTSTRAP_PASSWORD;
const childName = process.env.APP_BOOTSTRAP_CHILD_NAME;

if (!username || !password || !childName) {
  console.error('请设置 APP_BOOTSTRAP_USERNAME、APP_BOOTSTRAP_PASSWORD、APP_BOOTSTRAP_CHILD_NAME');
  process.exitCode = 1;
} else {
  // In Docker APP_DATABASE_PATH is /data/db/app.sqlite; locally it resolves to <repo>/data/db.
  const databasePath = process.env.APP_DATABASE_PATH ?? getConfig().databasePath;
  const database = openDatabase(databasePath);
  try {
    const account = createAccount(database, { username, password, childName });
    console.info(JSON.stringify({
      event: 'account_created',
      username: account.username,
      childName: account.childName,
      database: databasePath
    }));
  } catch (error) {
    console.error(error instanceof Error ? error.message : '账号创建失败');
    process.exitCode = 1;
  } finally {
    database.close();
  }
}
