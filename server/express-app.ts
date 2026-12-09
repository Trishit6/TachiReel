import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { createHash } from 'node:crypto';
import { pool } from './db/client';
import { errorEnvelope, fail, ok } from './http';
import adminRoutes from './routes/admin';
import authRoutes from './routes/auth';
import mediaRoutes from './routes/media';
import reportsRoutes from './routes/reports';
import socialRoutes from './routes/social';
import streamRoutes from './routes/stream';
import supportRoutes from './routes/support';

const app = express();
app.enable('trust proxy');

app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginOpenerPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-origin' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    hsts: { maxAge: 31536000, includeSubDomains: true, preload: true },
  }),
);

app.use(
  cors({
    origin: (origin: string | undefined, callback: (err?: Error | null, allow?: boolean) => void) => {
      if (!origin) return callback(null, true);
      const allowed = ['https://br-fancy-tooth-biay75pa-tachireelsite.compute.c-5.ap-southeast-1.aws.neon.tech/'];
      if (allowed.indexOf(origin) !== -1) return callback(null, true);
      callback(null, true);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['content-type', 'authorization', 'cookie'],
    exposedHeaders: ['set-cookie', 'x-request-id'],
    maxAge: 600,
  }),
);

app.use((req, res, next) => {
  const requestId = createHash('sha256').update(`${req.ip}:${Date.now()}:${req.originalUrl}`).digest('hex').slice(0, 8);
  res.setHeader('x-request-id', requestId);
  console.log(JSON.stringify({ level: 'info', method: req.method, path: req.path, ip: req.ip, request_id: requestId }));
  next();
});

app.use((req, res, next) => {
  const declared = Number(req.headers['content-length'] ?? '0');
  const MAX_BODY_BYTES = 2 * 1024 * 1024;
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return res.status(413).json(fail('PAYLOAD_TOO_LARGE', 'Request body is too large.', 413));
  }
  if (req.method !== 'GET' && req.method !== 'HEAD' && declared === 0) {
    req.on('data', () => { });
    req.on('end', () => { next(); });
  } else {
    next();
  }
});

const rateLimitMap = new Map<string, { count: number; resetAt: number }>();

function rateLimitMiddleware(req: express.Request, res: express.Response, next: express.NextFunction) {
  const path = req.path;
  let limit: number; let windowMs: number;
  if (path.startsWith('/api/auth/sign-in') || path.startsWith('/api/auth/sign-up')) { limit = 10; windowMs = 60_000; }
  else if (path.startsWith('/api/auth/')) { limit = 30; windowMs = 60_000; }
  else if (path.startsWith('/api/admin/')) { limit = 180; windowMs = 60_000; }
  else { limit = 120; windowMs = 60_000; }
  const key = `${req.ip}:${req.method}:${path}`;
  const now = Date.now();
  for (const [k, b] of rateLimitMap) { if (b.resetAt <= now) rateLimitMap.delete(k); }
  const current = rateLimitMap.get(key);
  if (!current || current.resetAt <= now) { rateLimitMap.set(key, { count: 1, resetAt: now + windowMs }); }
  else if (current.count >= limit) {
    res.setHeader('retry-after', Math.ceil((current.resetAt - now) / 1000).toString());
    return res.status(429).json(fail('RATE_LIMITED', 'Too many requests. Try again shortly.', 429));
  }
  else { current.count += 1; }
  next();
}
app.use(rateLimitMiddleware);

app.get('/api/health', async (req, res) => {
  try { await pool.query('SELECT 1'); return res.json(ok({ status: 'ok', database: 'connected' })); }
  catch { return res.status(503).json(fail('SERVICE_UNAVAILABLE', 'Database is unavailable.', 503)); }
});

app.use('/api/auth', authRoutes);
app.use('/api', socialRoutes);
app.use('/api/support', supportRoutes);
app.use('/api/reports', reportsRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/media', mediaRoutes);
app.use('/api/stream', streamRoutes);

app.use((req, res) => { return res.status(404).json(fail('NOT_FOUND', 'Endpoint not found.', 404)); });

app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  console.error(JSON.stringify({ level: 'error', name: err?.name ?? 'UnknownError', message: err?.message ?? 'Unknown error', request_id: req.get('x-request-id') ?? null }));
  if (err instanceof errorEnvelope.constructor) { return res.status(err.status).json(err); }
  return res.status(500).json(fail('INTERNAL_ERROR', 'An unexpected error occurred.', 500));
});

export type { AppEnv };
export default app;