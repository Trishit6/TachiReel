import express from 'express';
import { pool } from './db/client';
import { optionalEnv } from './services/env';
import defaultApp from './express-app';

// Create Express app (already configured in express-app.ts)
const app = defaultApp;

// Get port from environment
const port = Number(optionalEnv('PORT', '8787'));
if (!Number.isInteger(port) || port <= 0 || port > 65_535) {
  throw new Error('PORT must be a valid TCP port.');
}

// Start server
const server = app.listen(port, '0.0.0.0', () => {
  console.log(`TachiReel Express API listening on port ${port}`);
});

// Graceful shutdown
let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Shutting down, signal: ${signal}`);
  const timer = setTimeout(() => process.exit(1), 10_000);
  timer.unref();
  server.close(() => {
    void pool.end().finally(() => process.exit(0));
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));