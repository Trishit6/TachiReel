/**
 * Database connection and Drizzle ORM setup.
 * Uses MariaDB with connection pooling.
 */

import { drizzle } from 'drizzle-orm/mariadb';
import { createPool, type Pool } from 'mariadb';
import * as schema from '@tachireel/shared/db';

let pool: Pool | null = null;

export function getPool(): Pool {
  if (!pool) {
    pool = createPool({
      host: process.env.DB_HOST || 'localhost',
      port: Number(process.env.DB_PORT) || 3307,
      user: process.env.DB_USER || 'root',
      password: process.env.DB_PASSWORD || '1234',
      database: process.env.DB_NAME || 'tachireel',
      connectionLimit: Number(process.env.DB_POOL_SIZE) || 10,
      acquireTimeout: 30000,
      idleTimeout: 300000,
      // Enable SSL for production (RDS, etc.)
      ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
    });
  }
  return pool;
}

export function getDb() {
  return drizzle(getPool(), { schema, mode: 'default' });
}

// Health check
export async function checkDbConnection(): Promise<boolean> {
  try {
    const conn = await getPool().getConnection();
    await conn.ping();
    conn.release();
    return true;
  } catch (error) {
    console.error('Database connection failed:', error);
    return false;
  }
}

// Graceful shutdown
export async function closeDbConnection(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

export { schema };