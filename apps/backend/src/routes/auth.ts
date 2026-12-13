/**
 * Auth routes - email + password sign-up, sign-in, and the current session.
 */

import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'crypto';
import { eq } from 'drizzle-orm';
import { users } from '@tachireel/shared/db';
import { config } from '../config';
import { AppError, asyncHandler } from '../middleware/error';
import type { AuthenticatedRequest } from '../types';

const router = Router();
const RESERVED_USERNAMES = new Set(['admin', 'tachireel', 'support', 'help', 'root', 'system', 'moderator']);
const USERNAME_PATTERN = /^[a-z0-9._]{3,30}$/;

type UserRow = typeof users.$inferSelect;

function issueToken(user: UserRow): string {
  return jwt.sign(
    { staff: user.isStaff === true, role: user.adminRole ?? undefined },
    config.jwt.secret,
    { subject: user.id, jwtid: randomUUID(), expiresIn: config.jwt.expiresIn as jwt.SignOptions['expiresIn'] },
  );
}

function publicUser(user: UserRow) {
  return {
    id: user.id,
    username: user.username,
    display_name: user.displayName,
    email: user.email,
    avatar_url: user.avatarUrl,
    bio: user.bio ?? '',
    is_minor: user.isMinor === true,
    account_status: user.accountStatus ?? 'active',
    profile_visibility: user.profileVisibility ?? 'public',
    sensitive_content_opt_in: user.sensitiveContentOptIn === true,
    show_activity_status: user.showActivityStatus !== false,
    guardian_consent_status: user.guardianConsentStatus ?? 'not_required',
    is_staff: user.isStaff === true,
    admin_role: user.adminRole ?? null,
    created_at: user.createdAt ?? null,
  };
}

function normalizeUsername(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function readPassword(value: unknown): string {
  if (typeof value !== 'string' || value.length < 8) {
    throw new AppError('VALIDATION_ERROR', 'Use at least 8 characters for your password.', 400);
  }
  return value;
}

async function findByUsername(db: any, username: string) {
  const [row] = await db.select().from(users).where(eq(users.username, username)).limit(1);
  return row as UserRow | undefined;
}

// POST /auth/register - create an account and return a session token
router.post('/register', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const username = normalizeUsername(req.body?.username);
  const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
  const dateOfBirth = typeof req.body?.dateOfBirth === 'string' ? req.body.dateOfBirth : null;
  const password = readPassword(req.body?.password);

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new AppError('VALIDATION_ERROR', 'Enter a valid email address.', 400);
  }
  if (!USERNAME_PATTERN.test(username) || RESERVED_USERNAMES.has(username)) {
    throw new AppError('VALIDATION_ERROR', 'Choose another username.', 409);
  }
  if (displayName.length < 2) {
    throw new AppError('VALIDATION_ERROR', 'Add your full name.', 400);
  }

  const [emailTaken] = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  if (emailTaken) throw new AppError('EMAIL_TAKEN', 'That email already has an account.', 409);
  if (await findByUsername(db, username)) {
    throw new AppError('USERNAME_TAKEN', 'That username is already taken.', 409);
  }

  const id = randomUUID();
  const now = Date.now();
  const passwordHash = await bcrypt.hash(password, 12);

  await db.insert(users).values({
    id,
    // Routes resolve the profile with this column; manual accounts use their own id.
    clerkUserId: id,
    passwordHash,
    email,
    username,
    displayName,
    dateOfBirth,
    isMinor: false,
    accountStatus: 'active',
    profileVisibility: 'public',
    guardianConsentStatus: 'not_required',
    createdAt: now,
    updatedAt: now,
  });

  const [created] = await db.select().from(users).where(eq(users.id, id)).limit(1);
  res.status(201).json({ success: true, data: { token: issueToken(created), user: publicUser(created) } });
}));

// POST /auth/login
router.post('/login', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!email || !password) {
    throw new AppError('VALIDATION_ERROR', 'Enter your email and password.', 400);
  }

  const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (!user?.passwordHash || !(await bcrypt.compare(password, user.passwordHash))) {
    throw new AppError('INVALID_CREDENTIALS', 'That email and password did not match.', 401);
  }
  if (user.accountStatus === 'banned' || user.accountStatus === 'suspended') {
    throw new AppError('ACCOUNT_BLOCKED', 'This account is not active. Contact support for help.', 403);
  }

  res.json({ success: true, data: { token: issueToken(user), user: publicUser(user) } });
}));

// GET /auth/username-available?username=...
router.get('/username-available', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const username = normalizeUsername(req.query.username);
  if (!USERNAME_PATTERN.test(username)) {
    res.json({ success: true, data: { available: false, reason: 'invalid' } });
    return;
  }
  if (RESERVED_USERNAMES.has(username)) {
    res.json({ success: true, data: { available: false, reason: 'reserved' } });
    return;
  }
  const existing = await findByUsername(req.db!, username);
  res.json({ success: true, data: existing ? { available: false, reason: 'taken' } : { available: true } });
}));

// GET /auth/me - current account profile
router.get('/me', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const userId = req.auth?.userId;
  if (!userId) {
    res.status(401).json({ success: false, error: { code: 'UNAUTHENTICATED', message: 'Authentication required' } });
    return;
  }

  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Account not found' } });
    return;
  }

  res.json({ success: true, data: publicUser(user) });
}));

// POST /auth/password - change the password of the signed-in account
router.post('/password', asyncHandler(async (req: AuthenticatedRequest, res) => {
  const db = req.db!;
  const userId = req.auth?.userId;
  if (!userId) {
    res.status(401).json({ success: false, error: { code: 'UNAUTHENTICATED', message: 'Authentication required' } });
    return;
  }

  const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
  const newPassword = readPassword(req.body?.newPassword);

  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user?.passwordHash || !(await bcrypt.compare(currentPassword, user.passwordHash))) {
    throw new AppError('INVALID_CREDENTIALS', 'Your current password did not match.', 401);
  }

  await db
    .update(users)
    .set({ passwordHash: await bcrypt.hash(newPassword, 12), updatedAt: Date.now() })
    .where(eq(users.id, userId));

  res.json({ success: true, data: { ok: true } });
}));

// POST /auth/logout - tokens are stateless, so this only clears the client
router.post('/logout', asyncHandler(async (_req: AuthenticatedRequest, res) => {
  res.json({ success: true, data: { ok: true } });
}));

export { router as authRoutes };
