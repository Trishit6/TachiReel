/**
 * Extended Express types for the backend.
 */

import { MySql2Database } from 'drizzle-orm/mysql2';
import * as schema from '@tachireel/shared/db';
import type { AuthenticatedRequest as BaseAuthenticatedRequest } from './middleware/auth';

type MariaDB = MySql2Database<typeof schema>;

declare global {
  namespace Express {
    interface Request {
      db?: MariaDB;
    }
  }
}

// Re-export with db
export type AuthenticatedRequest = BaseAuthenticatedRequest & {
  db: MariaDB;
};