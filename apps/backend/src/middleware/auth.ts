/**
 * JWT auth middleware.
 * Verifies the access token issued by POST /api/v1/auth/register and /login.
 */

import { Request, Response, NextFunction } from 'express';
import { jwtVerify, type JWTPayload } from 'jose';
import { config } from '../config';

const secret = new TextEncoder().encode(config.jwt.secret);

export interface AuthenticatedRequest extends Request {
  auth?: {
    /** Local users.id; every route resolves the profile from it. */
    userId: string;
    sessionId: string;
    claims: JWTPayload;
  };
}

function readBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

export async function authMiddleware(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const token = readBearer(req);
  if (!token) {
    res.status(401).json({
      success: false,
      error: { code: 'UNAUTHENTICATED', message: 'Missing or invalid Authorization header' },
    });
    return;
  }

  try {
    const { payload } = await jwtVerify(token, secret);
    const userId = payload.sub;
    if (!userId) {
      res.status(401).json({
        success: false,
        error: { code: 'INVALID_TOKEN', message: 'Token missing required claims' },
      });
      return;
    }
    req.auth = { userId, sessionId: String(payload.jti ?? ''), claims: payload };
    next();
  } catch {
    res.status(401).json({
      success: false,
      error: { code: 'INVALID_TOKEN', message: 'Invalid or expired token' },
    });
  }
}

// Optional auth: a missing or invalid token does not fail the request.
export async function optionalAuthMiddleware(
  req: AuthenticatedRequest,
  _res: Response,
  next: NextFunction
): Promise<void> {
  const token = readBearer(req);
  if (!token) {
    next();
    return;
  }
  try {
    const { payload } = await jwtVerify(token, secret);
    const userId = payload.sub;
    if (userId) req.auth = { userId, sessionId: String(payload.jti ?? ''), claims: payload };
  } catch {
    // Ignore invalid tokens for optional auth.
  }
  next();
}

function denied(res: Response, message: string): void {
  res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message } });
}

// Staff-only middleware
export function requireStaff(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.auth?.claims) {
    res.status(401).json({
      success: false,
      error: { code: 'UNAUTHENTICATED', message: 'Authentication required' },
    });
    return;
  }

  const claims = req.auth.claims;
  const isStaff =
    claims.staff === true ||
    claims.admin === true ||
    claims.role === 'admin' ||
    claims.role === 'moderator';

  if (!isStaff) {
    denied(res, 'Staff access required');
    return;
  }

  next();
}

// Admin-only middleware
export function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.auth?.claims) {
    res.status(401).json({
      success: false,
      error: { code: 'UNAUTHENTICATED', message: 'Authentication required' },
    });
    return;
  }

  const claims = req.auth.claims;
  if (claims.admin !== true && claims.role !== 'admin') {
    denied(res, 'Admin access required');
    return;
  }

  next();
}

// Old names kept so existing route imports keep working.
export const clerkAuthMiddleware = authMiddleware;
export const optionalClerkAuthMiddleware = optionalAuthMiddleware;
