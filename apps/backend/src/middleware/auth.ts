/**
 * Clerk JWT validation middleware.
 * Validates Clerk session tokens using JWKS.
 */

import { Request, Response, NextFunction } from 'express';
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import { config } from '../config';

const JWKS = createRemoteJWKSet(new URL(config.clerk.jwksUrl));

export interface AuthenticatedRequest extends Request {
  auth?: {
    userId: string;
    sessionId: string;
    orgId?: string;
    claims: JWTPayload;
  };
}

export async function clerkAuthMiddleware(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      res.status(401).json({
        success: false,
        error: { code: 'UNAUTHENTICATED', message: 'Missing or invalid Authorization header' },
      });
      return;
    }

    const token = authHeader.slice(7);

    const { payload } = await jwtVerify(token, JWKS, {
      issuer: config.clerk.issuerUrl,
      audience: config.clerk.authorizedParties.length > 0 ? config.clerk.authorizedParties : undefined,
    });

    // Extract Clerk standard claims
    const userId = payload.sub as string;
    const sessionId = payload.sid as string;
    const orgId = payload.org_id as string | undefined;

    if (!userId || !sessionId) {
      res.status(401).json({
        success: false,
        error: { code: 'INVALID_TOKEN', message: 'Token missing required claims' },
      });
      return;
    }

    req.auth = {
      userId,
      sessionId,
      orgId,
      claims: payload,
    };

    next();
  } catch (error) {
    console.error('JWT verification failed:', error);
    res.status(401).json({
      success: false,
      error: { code: 'INVALID_TOKEN', message: 'Invalid or expired token' },
    });
  }
}

// Optional auth - doesn't fail if no token
export async function optionalClerkAuthMiddleware(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      next();
      return;
    }

    const token = authHeader.slice(7);
    const { payload } = await jwtVerify(token, JWKS, {
      issuer: config.clerk.issuerUrl,
    });

    const userId = payload.sub as string;
    const sessionId = payload.sid as string;

    if (userId && sessionId) {
      req.auth = {
        userId,
        sessionId,
        orgId: payload.org_id as string | undefined,
        claims: payload,
      };
    }
    next();
  } catch {
    // Ignore invalid tokens for optional auth
    next();
  }
}

// Staff-only middleware
export function requireStaff(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  if (!req.auth?.claims) {
    res.status(401).json({
      success: false,
      error: { code: 'UNAUTHENTICATED', message: 'Authentication required' },
    });
    return;
  }

  const isStaff = req.auth.claims['staff'] === true ||
    req.auth.claims['admin'] === true ||
    req.auth.claims['role'] === 'admin' ||
    req.auth.claims['role'] === 'moderator';

  if (!isStaff) {
    res.status(403).json({
      success: false,
      error: { code: 'FORBIDDEN', message: 'Staff access required' },
    });
    return;
  }

  next();
}

// Admin-only middleware
export function requireAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  if (!req.auth?.claims) {
    res.status(401).json({
      success: false,
      error: { code: 'UNAUTHENTICATED', message: 'Authentication required' },
    });
    return;
  }

  const isAdmin = req.auth.claims['admin'] === true || req.auth.claims['role'] === 'admin';

  if (!isAdmin) {
    res.status(403).json({
      success: false,
      error: { code: 'FORBIDDEN', message: 'Admin access required' },
    });
    return;
  }

  next();
}