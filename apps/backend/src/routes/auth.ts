/**
 * Auth routes - token refresh, me endpoint.
 */

import { Router } from 'express';
import { asyncHandler } from '../middleware/error';
import type { AuthenticatedRequest } from '../types';
import { config } from '../config';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { eq } from 'drizzle-orm';
import { users } from '@tachireel/shared/db';
import { randomUUID } from 'crypto';

const router = Router();
const JWKS = createRemoteJWKSet(new URL(config.clerk.jwksUrl));

// GET /auth/me - Get current user profile
router.get('/me', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const userId = req.auth!.userId;

  // Find or create user
  const [user] = await db
    .select()
    .from(users)
    .where(eq(users.clerkUserId, userId))
    .limit(1);

  if (!user) {
    // Create user from Clerk claims
    const clerkUserId = userId;
    const email = req.auth!.claims.email_address as string;
    const username = req.auth!.claims.username as string || `user_${clerkUserId.slice(0, 8)}`;
    const displayName = req.auth!.claims.full_name as string || username;

    const newUserId = randomUUID();
      await db
        .insert(users)
        .values({
          id: newUserId,
          clerkUserId,
          email,
          username,
          displayName,
          avatarUrl: req.auth!.claims.image_url as string,
          accountStatus: 'active',
          profileVisibility: 'public',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });

    const [newUser] = await db.select().from(users).where(eq(users.id, newUserId)).limit(1);

    res.json({ success: true, data: newUser });
    return;
  }

  res.json({ success: true, data: user });
}));

// POST /auth/refresh - Refresh access token
router.post('/refresh', asyncHandler(async (req: AuthenticatedRequest, res) => {
  // Clerk handles token refresh client-side
  // This endpoint exists for API compatibility
  res.json({
    success: true,
    data: {
      accessToken: req.headers.authorization?.slice(7),
      expiresIn: 3600,
    },
  });
}));

export { router as authRoutes };