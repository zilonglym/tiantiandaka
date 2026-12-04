import compression from 'compression';
import express, { Router } from 'express';
import helmet from 'helmet';
import path from 'node:path';
import { requireAdmin, requireAuth } from './auth/auth-middleware.js';
import { createAuthRouter } from './auth/auth-routes.js';
import { attachSessionTokenHash } from './database/request-session.js';
import { AppError } from './errors.js';
import { requireChildAccess } from './middleware/child-access.js';
import { createAttachmentRouter } from './routes/attachment-routes.js';
import { createDataRouter } from './routes/data-routes.js';
import { createEnglishRouter } from './routes/english-routes.js';
import { createRecordRouter } from './routes/record-routes.js';
import { createReviewRouter } from './routes/review-routes.js';
import { createTrainingRouter } from './routes/training-routes.js';
import { createWorkspaceRouter } from './routes/workspace-routes.js';
import { createAdminRouter } from './routes/admin-routes.js';

/**
 * Create the HTTP application with an injected database connection.
 * @param {import('better-sqlite3').Database} database Open database connection.
 * @param {{frontendPath?: string, uploadsPath?: string, appVersion?: string}} options Optional runtime paths.
 * @returns {import('express').Express} Configured Express application.
 */
export function createApp(database, {
  frontendPath,
  uploadsPath = path.resolve(process.cwd(), 'data/uploads'),
  appVersion = '0.1.0'
} = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet({
    crossOriginResourcePolicy: { policy: 'same-site' },
    contentSecurityPolicy: {
      directives: {
        // Authenticated attachment previews use short-lived blob URLs.
        imgSrc: ["'self'", 'data:', 'blob:'],
        // The app is served over plain HTTP on a private LAN; upgrading to HTTPS
        // breaks every asset request on non-localhost origins.
        upgradeInsecureRequests: null
      }
    }
  }));
  app.use(express.json({ limit: '1mb' }));
  // A cold load pulls ~260 KB of JS/CSS over the LAN Wi-Fi; gzip cuts that to ~75 KB.
  app.use(compression({ threshold: 1024 }));
  app.use((request, response, next) => {
    const startedAt = Date.now();
    const requestPath = request.originalUrl.split('?')[0];
    response.on('finish', () => {
      const durationMs = Date.now() - startedAt;
      const entry = {
        event: 'http_request',
        method: request.method,
        path: requestPath,
        status: response.statusCode,
        durationMs,
        ip: request.ip
      };
      if (durationMs > 500) {
        entry.slow = true;
      }
      console.info(JSON.stringify(entry));
    });
    next();
  });

  app.get('/api/health', (_request, response) => {
    try {
      database.prepare('SELECT 1').get();
      return response.json({ code: 200, message: 'ok', data: { status: 'healthy' } });
    } catch (error) {
      console.error(JSON.stringify({
        event: 'health_check_failed',
        message: error instanceof Error ? error.message : 'Unknown error'
      }));
      return response.status(503).json({
        code: 503,
        message: '数据库不可用',
        data: null
      });
    }
  });

  app.use(attachSessionTokenHash());
  app.use('/api', createAuthRouter(database));
  app.use('/api/admin', requireAuth(database), requireAdmin(), createAdminRouter(database));

  const childRouter = Router({ mergeParams: true });
  childRouter.use(requireChildAccess(database));
  childRouter.use(createWorkspaceRouter(database, { uploadsPath }));
  childRouter.use(createRecordRouter(database, { uploadsPath }));
  childRouter.use(createAttachmentRouter(database, { uploadsPath }));
  childRouter.use(createReviewRouter(database, { uploadsPath }));
  childRouter.use(createEnglishRouter(database));
  childRouter.use(createTrainingRouter(database, { uploadsPath }));
  childRouter.use(createDataRouter(database, { uploadsPath, appVersion }));
  app.use('/api/children/:childId', requireAuth(database), childRouter);

  app.use('/api', (_request, _response, next) => {
    next(new AppError(404, '接口不存在', 'NOT_FOUND'));
  });

  if (frontendPath) {
    // Vite fingerprints everything under /assets, so those files never change for a given URL.
    app.use('/assets', express.static(path.join(frontendPath, 'assets'), {
      index: false,
      immutable: true,
      maxAge: '365d'
    }));
    app.use(express.static(frontendPath, { index: false, maxAge: 0 }));
    app.use((request, response, next) => {
      if (request.method !== 'GET' || request.path.startsWith('/api/')) {
        return next();
      }
      return response.sendFile(path.join(frontendPath, 'index.html'), (error) => {
        if (error) {
          next(error);
        }
      });
    });
  }

  app.use((error, _request, response, _next) => {
    if (error?.name === 'MulterError') {
      const message = error.code === 'LIMIT_FILE_SIZE'
        ? '文件超过大小限制'
        : '文件上传失败，请重试';
      return response.status(400).json({ code: 400, message, data: null });
    }
    if (error?.type === 'entity.parse.failed') {
      return response.status(400).json({ code: 400, message: '请求内容格式不正确', data: null });
    }
    if (error?.type === 'entity.too.large') {
      return response.status(413).json({ code: 413, message: '请求内容过大', data: null });
    }

    const status = Number.isInteger(error.status) ? error.status : 500;
    if (status >= 500) {
      console.error(JSON.stringify({
        event: 'request_failed',
        message: error instanceof Error ? error.message : 'Unknown error'
      }));
    }
    return response.status(status).json({
      code: error.code ?? status,
      message: status >= 500 ? '服务器内部错误' : error.message,
      data: error.data ?? null
    });
  });

  return app;
}
