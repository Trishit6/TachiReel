/**
 * Create database if not exists.
 */

import { createPool } from 'mysql2/promise';
import { config } from '../config';

async function createDatabase() {
  const pool = createPool({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    connectionLimit: 1,
  });

  try {
    const conn = await pool.getConnection();
    await conn.query(`CREATE DATABASE IF NOT EXISTS \`${config.db.name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    console.log(`Database '${config.db.name}' created successfully`);
    conn.release();
  } catch (error) {
    console.error('Failed to create database:', error);
    throw error;
  } finally {
    await pool.end();
  }
}

createDatabase().catch((error) => {
  console.error('Fatal error:', error);
  process.exit(1);
});