const mysql = require('mysql2/promise');

async function createDatabase() {
  const pool = mysql.createPool({
    host: 'localhost',
    port: 3307,
    user: 'root',
    password: '1234',
    connectionLimit: 1,
  });

  try {
    const conn = await pool.getConnection();
    await conn.query("CREATE DATABASE IF NOT EXISTS `tachireel` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
    console.log('Database "tachireel" created successfully');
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