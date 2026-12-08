import 'dotenv/config';

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value || value.trim() === '') {
    throw new Error(`${name} is required to start the TachiReel server.`);
  }
  return value.trim();
}

export function optionalEnv(name: string, fallback = ''): string {
  const value = process.env[name];
  return value && value.trim() !== '' ? value.trim() : fallback;
}

export function getAppUrl(): string {
  const raw =
    process.env.APP_URL ??
    process.env.EXPO_PUBLIC_APP_URL ??
    `http://localhost:${process.env.PORT ?? '8787'}`;
  return new URL(raw).toString().replace(/\/$/, '');
}

export function isProduction(): boolean {
  return process.env.NODE_ENV === 'production';
}
