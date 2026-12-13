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
  // 0.0.0.0 accepts connections from the phone on the same Wi-Fi.
  host: optionalEnv('HOST', '0.0.0.0'),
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

  // Session tokens (email + password auth). Set JWT_SECRET in production.
  jwt: {
    secret: optionalEnv('JWT_SECRET', 'tachireel-dev-secret-change-me'),
    expiresIn: optionalEnv('JWT_EXPIRES_IN', '30d'),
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
    origin: optionalEnv('CORS_ORIGIN', '*')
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
    corsOrigin: optionalEnv('SOCKET_CORS_ORIGIN', '*')
      .split(',')
      .map((s) => s.trim()),
    pingInterval: optionalEnvNumber('SOCKET_PING_INTERVAL', 25000),
    pingTimeout: optionalEnvNumber('SOCKET_PING_TIMEOUT', 20000),
  },

  // Email (Resend)
  email: {
    apiKey: optionalEnv('RESEND_API_KEY', ''),
    from: optionalEnv('EMAIL_FROM', 'TachiReel <no-reply@tachireel.app>'),
    appUrl: optionalEnv('APP_URL', 'http://localhost:8081'),
  },

  // App URLs
  app: {
    url: optionalEnv('APP_URL', 'http://localhost:8081'),
    webUrl: optionalEnv('WEB_URL', 'http://localhost:8081'),
  },

  // Logging
  log: {
    level: optionalEnv('LOG_LEVEL', 'info'),
    pretty: optionalEnvBoolean('LOG_PRETTY', false),
  },
} as const;

export type Config = typeof config;