import { Hono } from 'hono';
import { z } from 'zod';
import { auth, forwardAuth, requireAuth } from '../auth';
import { fail, ok, readJson, readQuery, type AppEnv } from '../http';

const router = new Hono<AppEnv>();

const signUpSchema = z.object({
  name: z.string().min(2).max(80),
  email: z.email().max(254),
  password: z.string().min(8).max(128),
  username: z
    .string()
    .min(3)
    .max(30)
    .regex(/^[a-zA-Z0-9_]+$/, 'Username may only contain letters, numbers, and underscores.'),
  date_of_birth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.'),
  display_name: z.string().max(80).optional(),
  country: z.string().length(2).optional(),
});

const signInSchema = z.object({
  email: z.email().max(254),
  password: z.string().min(1).max(128),
  rememberMe: z.boolean().optional(),
});

router.get('/me', async (c) => {
  const user = await requireAuth(c);
  return c.json(ok(user));
});

router.post('/sign-up', async (c) => {
  const body = await readJson(c, signUpSchema);
  return forwardAuth(c, '/sign-up/email', {
    name: body.name,
    email: body.email,
    password: body.password,
    username: body.username,
    date_of_birth: body.date_of_birth,
    ...(body.display_name ? { display_name: body.display_name } : {}),
    ...(body.country ? { country: body.country } : {}),
  });
});

router.post('/sign-in', async (c) => {
  const body = await readJson(c, signInSchema);
  return forwardAuth(c, '/sign-in/email', {
    email: body.email,
    password: body.password,
    rememberMe: body.rememberMe ?? true,
  });
});

router.post('/sign-out', async (c) => {
  await requireAuth(c);
  return forwardAuth(c, '/sign-out', {});
});

router.post('/forgot-password', async (c) => {
  const body = await readJson(c, z.object({ email: z.email().max(254) }));
  return forwardAuth(c, '/request-password-reset', { email: body.email });
});

router.post('/reset-password', async (c) => {
  const body = await readJson(
    c,
    z.object({ token: z.string().min(10), newPassword: z.string().min(8).max(128) }),
  );
  return forwardAuth(c, '/reset-password', {
    token: body.token,
    newPassword: body.newPassword,
  });
});

router.post('/resend-verification', async (c) => {
  const body = await readJson(c, z.object({ email: z.email().max(254) }));
  return forwardAuth(c, '/send-verification-email', { email: body.email });
});

router.get('/verify-email', async (c) => {
  const query = readQuery(c, z.object({ token: z.string().min(10) }));
  try {
    const result = await auth.api.verifyEmail({ query: { token: query.token } });
    return c.json(ok({ verified: result?.status ?? true }));
  } catch (error) {
    if (error instanceof Error && error.message.toLowerCase().includes('token')) {
      throw fail('INVALID_TOKEN', 'The verification link is invalid or expired.', 400);
    }
    throw fail('VERIFICATION_FAILED', 'Email verification could not be completed.', 400);
  }
});

export default router;
