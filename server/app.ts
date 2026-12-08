import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { auth } from './auth';
import { pool } from './db/client';
import { errorEnvelope, fail, ok, type AppEnv } from './http';
import { bodyLimit, onError, rateLimiter, requestLogger } from './middleware';
import adminRoutes from './routes/admin';
import authRoutes from './routes/auth';
import mediaRoutes from './routes/media';
import reportsRoutes from './routes/reports';
import socialRoutes from './routes/social';
import streamRoutes from './routes/stream';
import supportRoutes from './routes/support';
import { getAppUrl, optionalEnv } from './services/env';

export function createApp(): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const allowedOrigins = new Set(
    [getAppUrl(), optionalEnv('EXPO_PUBLIC_APP_URL')]
      .filter(Boolean)
      .map((value) => new URL(value).origin),
  );

  app.use('*', requestLogger);
  app.use('*', bodyLimit);
  app.use(
    '*',
    cors({
      origin: (origin) => (origin && allowedOrigins.has(origin) ? origin : undefined),
      credentials: true,
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['content-type', 'authorization', 'cookie'],
      exposeHeaders: ['set-cookie', 'x-request-id'],
      maxAge: 600,
    }),
  );
  app.use('*', rateLimiter);

  app.get('/api/health', async (c) => {
    try {
      await pool.query('SELECT 1');
      return c.json(ok({ status: 'ok', database: 'connected' }));
    } catch {
      return c.json(errorEnvelope(fail('SERVICE_UNAVAILABLE', 'Database is unavailable.', 503)), 503);
    }
  });

  app.route('/api/auth', authRoutes);
  app.all('/api/auth/*', (c) => auth.handler(c.req.raw));
  app.route('/api', socialRoutes);
  app.route('/api/support', supportRoutes);
  app.route('/api/reports', reportsRoutes);
  app.route('/api/admin', adminRoutes);
  app.route('/api/media', mediaRoutes);
  app.route('/api/stream', streamRoutes);

  app.notFound((c) =>
    c.json(errorEnvelope(fail('NOT_FOUND', 'Endpoint not found.', 404)), 404),
  );
  app.onError(onError);
  return app;
}

export const app = createApp();
