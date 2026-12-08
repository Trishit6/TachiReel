import type { Context } from 'hono';
import { betterAuth, APIError } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { hashPassword, verifyPassword } from 'better-auth/crypto';
import { eq, or } from 'drizzle-orm';
import { db } from './db/client';
import {
  accounts,
  notification_preferences,
  profiles,
  sessions,
  system_events,
  user_settings,
  users,
  verification_tokens,
} from './db/schema';
import { fail, ok, type AppEnv, type AuthUser } from './http';
import { getAppUrl, isProduction, requireEnv } from './services/env';
import { enqueueJob } from './services/jobs';
import { passwordResetMail, verificationMail } from './services/mail';

const DAY = 24 * 60 * 60;

function normalizeDateOfBirth(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new APIError('BAD_REQUEST', { code: 'BAD_REQUEST', message: 'A valid date of birth is required.' });
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new APIError('BAD_REQUEST', { code: 'BAD_REQUEST', message: 'A valid date of birth is required.' });
  }
  if (date.getTime() > Date.now()) {
    throw new APIError('BAD_REQUEST', { code: 'BAD_REQUEST', message: 'Date of birth cannot be in the future.' });
  }
  return value;
}

export function deriveMinor(dateOfBirth: string): boolean {
  const dob = new Date(`${dateOfBirth}T00:00:00.000Z`);
  const now = new Date();
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const monthDelta = now.getUTCMonth() - dob.getUTCMonth();
  if (monthDelta < 0 || (monthDelta === 0 && now.getUTCDate() < dob.getUTCDate())) age -= 1;
  return age < 18;
}

function sanitizeUsername(value: string): string {
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '')
    .replace(/^_+|_+$/g, '')
    .slice(0, 30);
  if (cleaned.length < 3) return `user_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  return cleaned;
}

async function uniqueUsername(candidate: string): Promise<string> {
  let username = sanitizeUsername(candidate);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const taken = await db
      .select({ id: users.id })
      .from(users)
      .where(or(eq(users.username, username), eq(users.email, `${username}@generated.local`)))
      .limit(1);
    const profileTaken = await db
      .select({ id: profiles.id })
      .from(profiles)
      .where(eq(profiles.username, username))
      .limit(1);
    if (!taken[0] && !profileTaken[0]) return username;
    username = `${sanitizeUsername(candidate).slice(0, 20)}_${crypto.randomUUID().slice(0, 6)}`;
  }
  throw new APIError('CONFLICT', { code: 'CONFLICT', message: 'Could not allocate a unique username.' });
}

export const auth = betterAuth({
  baseURL: getAppUrl(),
  secret: requireEnv('BETTER_AUTH_SECRET'),
  trustedOrigins: [getAppUrl()],
  database: drizzleAdapter(db, {
    provider: 'pg',
    schema: {
      user: users,
      account: accounts,
      session: sessions,
      verification: verification_tokens,
    },
  }),
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
    maxPasswordLength: 128,
    requireEmailVerification: true,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, token }) => {
      const url = `${getAppUrl()}/reset-password?token=${encodeURIComponent(token)}`;
      const mail = passwordResetMail(url);
      await enqueueJob('password_reset', {
        to: user.email,
        subject: mail.subject,
        text: mail.text,
        user_id: user.id,
      });
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    sendOnSignIn: true,
    autoSignInAfterVerification: true,
    expiresIn: DAY,
    sendVerificationEmail: async ({ user, token }) => {
      const url = `${getAppUrl()}/api/auth/verify-email?token=${encodeURIComponent(token)}`;
      const mail = verificationMail(url);
      await enqueueJob('email_verification', {
        to: user.email,
        subject: mail.subject,
        text: mail.text,
        user_id: user.id,
      });
    },
  },
  session: {
    expiresIn: 7 * DAY,
    updateAge: DAY,
    disableSessionRefresh: false,
  },
  user: {
    additionalFields: {
      username: { type: 'string', required: false },
      display_name: { type: 'string', required: false },
      date_of_birth: { type: 'string', required: false },
      is_minor: { type: 'boolean', required: false, defaultValue: false },
      account_status: { type: 'string', required: false, defaultValue: 'active' },
      profile_visibility: { type: 'string', required: false, defaultValue: 'public' },
      guardian_consent_status: { type: 'string', required: false, defaultValue: 'not_required' },
      sensitive_content_opt_in: { type: 'boolean', required: false, defaultValue: false },
      country: { type: 'string', required: false },
    },
  },
  advanced: {
    cookiePrefix: 'tachireel',
    useSecureCookies: isProduction(),
    defaultCookieAttributes: {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProduction(),
      path: '/',
    },
  },
  databaseHooks: {
    user: {
      create: {
        before: async (user) => {
          const dateOfBirth = normalizeDateOfBirth(user.date_of_birth);
          const isMinor = deriveMinor(dateOfBirth);
          const username = await uniqueUsername(
            typeof user.username === 'string' && user.username.length > 0
              ? user.username
              : typeof user.name === 'string'
                ? user.name
                : String(user.email).split('@')[0] ?? 'user',
          );
          return {
            data: {
              ...user,
              username,
              display_name:
                typeof user.display_name === 'string' && user.display_name.length > 0
                  ? user.display_name
                  : (user.name ?? username),
              date_of_birth: dateOfBirth,
              is_minor: isMinor,
              account_status: isMinor ? 'pending_guardian' : 'active',
              guardian_consent_status: isMinor ? 'pending' : 'not_required',
              sensitive_content_opt_in: false,
              country: typeof user.country === 'string' ? user.country.slice(0, 2) : null,
            },
          };
        },
        after: async (user) => {
          const dateOfBirth = normalizeDateOfBirth(user.date_of_birth);
          const isMinor = deriveMinor(dateOfBirth);
          const username = sanitizeUsername(
            typeof user.username === 'string' && user.username.length > 0
              ? user.username
              : String(user.email).split('@')[0] ?? 'user',
          );
          try {
            await db
              .insert(profiles)
              .values({
                id: user.id,
                username,
                display_name: typeof user.display_name === 'string' ? user.display_name : user.name,
                is_minor: isMinor,
                account_status: isMinor ? 'pending_guardian' : 'active',
                guardian_consent_status: isMinor ? 'pending' : 'not_required',
                sensitive_content_opt_in: false,
                date_of_birth: dateOfBirth,
                country: typeof user.country === 'string' ? user.country.slice(0, 2) : null,
              })
              .onConflictDoNothing();
            await db.insert(user_settings).values({ user_id: user.id }).onConflictDoNothing();
            await db
              .insert(notification_preferences)
              .values({ user_id: user.id })
              .onConflictDoNothing();
          } catch (error) {
            await db.delete(users).where(eq(users.id, user.id));
            throw error;
          }
        },
      },
    },
    session: {
      create: {
        before: async (session) => {
          const rows = await db
            .select({ account_status: users.account_status, deleted_at: users.deleted_at })
            .from(users)
            .where(eq(users.id, session.userId))
            .limit(1);
          const row = rows[0];
          if (!row || row.deleted_at || !['active', 'pending_guardian'].includes(row.account_status)) {
            return false;
          }
          return;
        },
      },
    },
  },
});

export async function getSessionUser(request: Request): Promise<AuthUser | null> {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return null;
  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      image: users.image,
      emailVerified: users.emailVerified,
      username: users.username,
      display_name: users.display_name,
      is_minor: users.is_minor,
      account_status: users.account_status,
      guardian_consent_status: users.guardian_consent_status,
      deleted_at: users.deleted_at,
    })
    .from(users)
    .where(eq(users.id, session.user.id))
    .limit(1);
  const row = rows[0];
  if (!row || row.deleted_at || !['active', 'pending_guardian'].includes(row.account_status)) {
    return null;
  }
  return {
    id: row.id,
    email: row.email,
    name: row.name ?? row.username ?? row.email,
    image: row.image,
    emailVerified: row.emailVerified,
    username: row.username,
    display_name: row.display_name,
    is_minor: row.is_minor,
    account_status: row.account_status,
    guardian_consent_status: row.guardian_consent_status,
  };
}

export async function requireAuth(c: Context<AppEnv>): Promise<AuthUser> {
  const existing = c.get('user');
  if (existing) return existing;
  const user = await getSessionUser(c.req.raw);
  if (!user) throw fail('UNAUTHORIZED', 'Sign in is required.', 401);
  c.set('user', user);
  return user;
}

export async function forwardAuth(
  c: Context<AppEnv>,
  path: string,
  body?: Record<string, unknown>,
): Promise<Response> {
  const url = new URL(`/api/auth${path}`, getAppUrl());
  const headers = new Headers();
  const cookie = c.req.raw.headers.get('cookie');
  if (cookie) headers.set('cookie', cookie);
  const origin = c.req.raw.headers.get('origin');
  if (origin) headers.set('origin', origin);
  const userAgent = c.req.raw.headers.get('user-agent');
  if (userAgent) headers.set('user-agent', userAgent);
  const forwardedFor = c.req.raw.headers.get('x-forwarded-for');
  if (forwardedFor) headers.set('x-forwarded-for', forwardedFor);
  if (body !== undefined) headers.set('content-type', 'application/json');

  const response = await auth.handler(
    new Request(url, {
      method: body === undefined ? c.req.method : 'POST',
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );

  const payload: unknown = await response.json();
  const status = response.ok ? 200 : response.status;
  const outputHeaders = new Headers({ 'content-type': 'application/json; charset=utf-8' });
  const setCookie = response.headers.get('set-cookie');
  if (setCookie) outputHeaders.set('set-cookie', setCookie);

  if (!response.ok) {
    if (path === '/sign-in/email') {
      const email = body && typeof body.email === 'string' ? body.email : null;
      await db.insert(system_events).values({
        event_type: 'auth.login_failed',
        severity: 'warn',
        message: 'Failed sign-in attempt.',
        metadata: { email },
      });
    }
    const errorPayload =
      typeof payload === 'object' && payload !== null
        ? (payload as Record<string, unknown>)
        : {};
    const message =
      typeof errorPayload.message === 'string' ? errorPayload.message : 'Authentication request failed.';
    const code =
      typeof errorPayload.code === 'string' ? errorPayload.code : errorPayload.status?.toString() ?? 'AUTH_ERROR';
    return new Response(JSON.stringify({ ok: false, error: { code, message } }), {
      status,
      headers: outputHeaders,
    });
  }

  const safePayload =
    typeof payload === 'object' && payload !== null
      ? Object.fromEntries(
          Object.entries(payload as Record<string, unknown>).filter(([key]) => key !== 'token'),
        )
      : payload;
  return new Response(JSON.stringify(ok(safePayload)), { status, headers: outputHeaders });
}

export { hashPassword, verifyPassword };
