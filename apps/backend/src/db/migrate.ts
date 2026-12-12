/**
 * Database migration and initialization script.
 * Creates the database and runs Drizzle migrations.
 */

import { createPool } from 'mysql2/promise';
import { drizzle } from 'drizzle-orm/mysql2';
import { migrate } from 'drizzle-orm/mysql2/migrator';
import * as schema from '@tachireel/shared/db';
import { config } from '../config';

async function createDatabaseIfNotExists(): Promise<void> {
  const adminPool = createPool({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    connectionLimit: 1,
  });

  try {
    const conn = await adminPool.getConnection();
    await conn.query(`CREATE DATABASE IF NOT EXISTS \`${config.db.name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    console.log(`Database '${config.db.name}' ready`);
    conn.release();
  } catch (error) {
    console.error('Failed to create database:', error);
    throw error;
  } finally {
    await adminPool.end();
  }
}

async function runMigrations(): Promise<void> {
  const pool = createPool({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database: config.db.name,
    connectionLimit: 1,
  });

  const db = drizzle(pool, { schema, mode: 'default' });

  try {
    // Create migrations folder if it doesn't exist
    const fs = await import('fs');
    const path = await import('path');
    const migrationsDir = path.join(__dirname, '../../migrations');
    if (!fs.existsSync(migrationsDir)) {
      fs.mkdirSync(migrationsDir, { recursive: true });
    }

    // Run migrations
    await migrate(db, { migrationsFolder: migrationsDir });
    console.log('Migrations completed successfully');
  } catch (error) {
    console.error('Migration failed:', error);
    throw error;
  } finally {
    await pool.end();
  }
}

async function main(): Promise<void> {
  console.log('Initializing database...');
  await createDatabaseIfNotExists();
  await runMigrations();
  console.log('Database initialization complete');
}

main().catch((error) => {
  console.error('Fatal error:', error);
  process.exit(1);
});