-- TachiReel Database Initialization
-- This runs automatically when MariaDB container starts for the first time

-- Create database user if not exists
CREATE USER IF NOT EXISTS 'tachireel'@'%' IDENTIFIED BY 'tachireel_secure_password';
GRANT ALL PRIVILEGES ON `tachireel`.* TO 'tachireel'@'%';
FLUSH PRIVILEGES;

-- Set timezone
SET time_zone = '+00:00';

-- Optimize for JSON operations
SET GLOBAL sql_mode = 'STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION';