/**
 * Backend configuration.
 * All environment variables with validation and defaults.
 */

const requiredEnv = (key: string): string => {
  const value = process.env[key];
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
};

const optionalEnv = (key: string, defaultValue: string): string => {
  return process.env[key] || defaultValue;
};

const optionalEnvNumber = (key: string, defaultValue: number): number => {
  const value = process.env[key];
  return value ? Number(value) : defaultValue;
};

const optionalEnvBoolean = (key: string, defaultValue: boolean): boolean => {
  const value = process.env[key];
  if (!value) return defaultValue;
  return value.toLowerCase() === 'true';
};

export const config = {
  // Server
  port: optionalEnvNumber('PORT', 3000),
  nodeEnv: optionalEnv('NODE_ENV', 'development'),
  apiPrefix: '/api/v1',

  // Database
  db: {
    host: requiredEnv('DB_HOST'),
    port: optionalEnvNumber('DB_PORT', 3307),
    user: requiredEnv('DB_USER'),
    password: requiredEnv('DB_PASSWORD'),
    name: requiredEnv('DB_NAME'),
    poolSize: optionalEnvNumber('DB_POOL_SIZE', 10),
    ssl: optionalEnvBoolean('DB_SSL', false),
  },

  // Clerk Auth
  clerk: {
    publishableKey: requiredEnv('CLERK_PUBLISHABLE_KEY'),
    secretKey: requiredEnv('CLERK_SECRET_KEY'),
    jwtTemplate: optionalEnv('CLERK_JWT_TEMPLATE', 'convex'),
    issuerUrl: requiredEnv('CLERK_ISSUER_URL'), // e.g., https://your-instance.clerk.accounts.dev
    jwksUrl: requiredEnv('CLERK_JWKS_URL'), // e.g., https://your-instance.clerk.accounts.dev/.well-known/jwks.json
    authorizedParties: optionalEnv('CLERK_AUTHORIZED_PARTIES', '').split(',').filter(Boolean),
  },

  // File Storage (Local)
  storage: {
    uploadDir: optionalEnv('UPLOAD_DIR', '/app/uploads'),
    maxFileSize: optionalEnvNumber('MAX_FILE_SIZE', 50 * 1024 * 1024), // 50MB
    allowedMimeTypes: optionalEnv('ALLOWED_MIME_TYPES', 'image/jpeg,image/png,image/webp,image/heic,image/heif,video/mp4,video/quicktime,video/webm,application/pdf,text/plain')
      .split(',')
      .map((s) => s.trim()),
    avatarMaxSize: optionalEnvNumber('AVATAR_MAX_SIZE', 5 * 1024 * 1024), // 5MB
    supportMaxSize: optionalEnvNumber('SUPPORT_MAX_SIZE', 10 * 1024 * 1024), // 10MB
    postMaxSize: optionalEnvNumber('POST_MAX_SIZE', 50 * 1024 * 1024), // 50MB
  },

  // CORS
  cors: {
    origin: optionalEnv('CORS_ORIGIN', 'http://localhost:8081,https://tachireel.vercel.app')
      .split(',')
      .map((s) => s.trim()),
    credentials: true,
  },

  // Rate Limiting
  rateLimit: {
    windowMs: optionalEnvNumber('RATE_LIMIT_WINDOW_MS', 15 * 60 * 1000), // 15 minutes
    maxRequests: optionalEnvNumber('RATE_LIMIT_MAX', 100),
  },

  // Socket.io
  socket: {
    corsOrigin: optionalEnv('SOCKET_CORS_ORIGIN', 'http://localhost:8081,https://tachireel.vercel.app')
      .split(',')
      .map((s) => s.trim()),
    pingInterval: optionalEnvNumber('SOCKET_PING_INTERVAL', 25000),
    pingTimeout: optionalEnvNumber('SOCKET_PING_TIMEOUT', 20000),
  },

  // Email (Resend)
  email: {
    apiKey: requiredEnv('RESEND_API_KEY'),
    from: requiredEnv('EMAIL_FROM'),
    appUrl: requiredEnv('APP_URL'),
  },

  // App URLs
  app: {
    url: requiredEnv('APP_URL'),
    webUrl: requiredEnv('WEB_URL'),
  },

  // Logging
  log: {
    level: optionalEnv('LOG_LEVEL', 'info'),
    pretty: optionalEnvBoolean('LOG_PRETTY', false),
  },
} as const;

export type Config = typeof config;