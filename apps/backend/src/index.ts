/**
 * TachiReel Express Backend Entry Point
 * REST API + Socket.io for real-time features
 */

import 'dotenv/config';
import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import multer from 'multer';

import { config } from './config';
import { getDb, checkDbConnection, closeDbConnection } from './db';
import { errorHandler, notFoundHandler, asyncHandler } from './middleware/error';
import { authMiddleware, AuthenticatedRequest } from './middleware/auth';
import { initializeSocket } from './socket';

// ============================================
// EXPRESS APP SETUP
// ============================================

const app = express();
const httpServer = createServer(app);

// Socket.io
export const io = new Server(httpServer, {
  cors: {
    origin: config.socket.corsOrigin,
    credentials: true,
  },
  pingInterval: config.socket.pingInterval,
  pingTimeout: config.socket.pingTimeout,
});

// Initialize Socket.io handlers
initializeSocket(io);

// Trust proxy (for nginx/load balancer)
app.set('trust proxy', 1);

// Security middleware
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  contentSecurityPolicy: false, // We'll handle CSP via nginx
}));

// CORS. `CORS_ORIGIN=*` (the default for local development) accepts any
// origin, so a phone or browser on the same Wi-Fi can call the API.
const allowAllOrigins = config.cors.origin.includes('*');
app.use(cors({
  origin: allowAllOrigins ? true : config.cors.origin,
  credentials: allowAllOrigins ? false : config.cors.credentials,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
}));

// Rate limiting
const limiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  max: config.rateLimit.maxRequests,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: { code: 'RATE_LIMITED', message: 'Too many requests, please try again later' },
  },
});
app.use(limiter);

// Body parsing
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Multer for file uploads (memory storage for processing)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: config.storage.maxFileSize,
  },
  fileFilter: (_req, file, cb) => {
    if (config.storage.allowedMimeTypes.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error(`File type ${file.mimetype} not allowed`));
    }
  },
});

// Health check (no auth)
app.get(`${config.apiPrefix}/health`, asyncHandler(async (_req, res) => {
  const dbOk = await checkDbConnection();
  res.json({
    success: true,
    data: {
      status: dbOk ? 'ok' : 'degraded',
      timestamp: Date.now(),
      uptime: process.uptime(),
      database: dbOk ? 'connected' : 'disconnected',
    },
  });
}));

// ============================================
// AUTHENTICATED ROUTES
// ============================================

// Make DB available on request
app.use(config.apiPrefix, (req: AuthenticatedRequest, _res, next) => {
  req.db = getDb();
  next();
});

// Sign-up, sign-in and the username check are open to anonymous callers.
// Signed media links carry their own HMAC, so no bearer token is needed.
const PUBLIC_ROUTES = new Set(['/auth/register', '/auth/login', '/auth/username-available', '/media/file']);

app.use(config.apiPrefix, (req, res, next) => {
  if (PUBLIC_ROUTES.has(req.path)) {
    next();
    return;
  }
  void authMiddleware(req as AuthenticatedRequest, res, next);
});

// Import and mount route modules
import { authRoutes } from './routes/auth';
import { userRoutes } from './routes/users';
import { postRoutes } from './routes/posts';
import { commentRoutes } from './routes/comments';
import { conversationRoutes } from './routes/conversations';
import { messageRoutes } from './routes/messages';
import { notificationRoutes } from './routes/notifications';
import { mediaRoutes } from './routes/media';
import { searchRoutes } from './routes/search';
import { reelyxRoutes } from './routes/reelyx';
import { followRoutes } from './routes/follows';
import { blockRoutes } from './routes/blocks';
import { callRoutes } from './routes/calls';
import { supportRoutes } from './routes/support';
import { adminRoutes } from './routes/admin';

app.use(`${config.apiPrefix}/auth`, authRoutes);
app.use(`${config.apiPrefix}/users`, userRoutes);
app.use(`${config.apiPrefix}/posts`, postRoutes);
app.use(`${config.apiPrefix}/comments`, commentRoutes);
app.use(`${config.apiPrefix}/conversations`, conversationRoutes);
app.use(`${config.apiPrefix}/messages`, messageRoutes);
app.use(`${config.apiPrefix}/notifications`, notificationRoutes);
app.use(`${config.apiPrefix}/media`, mediaRoutes);
app.use(`${config.apiPrefix}/search`, searchRoutes);
app.use(`${config.apiPrefix}/reelyx`, reelyxRoutes);
app.use(`${config.apiPrefix}/follows`, followRoutes);
app.use(`${config.apiPrefix}/blocks`, blockRoutes);
app.use(`${config.apiPrefix}/calls`, callRoutes);
app.use(`${config.apiPrefix}/support`, supportRoutes);
app.use(`${config.apiPrefix}/admin`, adminRoutes);

// Global error handlers
app.use(notFoundHandler);
app.use(errorHandler);

// ============================================
// GRACEFUL SHUTDOWN
// ============================================

let isShuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (isShuttingDown) return;
  isShuttingDown = true;

  console.log(`${signal} received, shutting down gracefully...`);

  // Stop accepting new connections
  httpServer.close(async () => {
    console.log('HTTP server closed');

    // Close database connections
    await closeDbConnection();

    // Close Socket.io
    io.close(() => {
      console.log('Socket.io closed');
    });

    process.exit(0);
  });

  // Force shutdown after 30 seconds
  setTimeout(() => {
    console.error('Forced shutdown after timeout');
    process.exit(1);
  }, 30000);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// ============================================
// START SERVER
// ============================================

// Listen on every interface so devices on the LAN can reach the API.
httpServer.listen(config.port, config.host, () => {
  console.log(`
╔══════════════════════════════════════════════════════════════╗
║  TachiReel Backend v1.0.0                                     ║
║  Environment: ${config.nodeEnv.padEnd(47)}║
║  Host: ${config.host.padEnd(53)}║
║  Port: ${String(config.port).padEnd(52)}║
║  API Prefix: ${config.apiPrefix.padEnd(46)}║
║  Database: ${config.db.host}:${config.db.port}/${config.db.name.padEnd(46)}║
╚══════════════════════════════════════════════════════════════╝
  `);
});

export { app, httpServer };