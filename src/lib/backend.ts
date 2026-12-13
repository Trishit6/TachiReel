/**
 * Client for the TachiReel Express backend (apps/backend).
 *
 * This replaces the former Convex client. Screens keep calling
 * `useQuery(api.posts.feed, args)` and `backend.mutation(api.x.y, args)`; each
 * `api.*` entry is a named reference that maps to one REST endpoint in STORE
 * below. Add an entry there when you port another feature.
 */

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { authStorage } from './storage';

const API_BASE = (process.env.EXPO_PUBLIC_API_URL ?? '').trim().replace(/\/+$/, '');
const API_PREFIX = '/api/v1';

/** True when EXPO_PUBLIC_API_URL points at a running backend. */
export const isBackendConfigured = Boolean(API_BASE);
/** Old name kept for screens that still import it. */
export const isConvexConfigured = isBackendConfigured;
/** Preview data is used only when no backend is configured. */
export const isDemoMode = !isBackendConfigured;

export class BackendError extends Error {
  constructor(
    message: string,
    readonly code: string = 'BACKEND_ERROR',
    readonly status: number = 0,
  ) {
    super(message);
    this.name = 'BackendError';
  }
}

// ============================================
// SESSION TOKEN STORE
// ============================================

const TOKEN_KEY = 'tachireel.session';

type AuthState = { token: string | null; userId: string | null; ready: boolean };

let authState: AuthState = { token: null, userId: null, ready: false };
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function setAuthState(next: Partial<AuthState>) {
  authState = { ...authState, ...next };
  emit();
}

function userIdFromToken(token: string | null): string | null {
  if (!token) return null;
  const payload = token.split('.')[1];
  if (!payload) return null;
  try {
    const json = JSON.parse(decodeBase64Url(payload)) as { sub?: string };
    return typeof json.sub === 'string' ? json.sub : null;
  } catch {
    return null;
  }
}

function decodeBase64Url(value: string): string {
  const normalised = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalised.padEnd(Math.ceil(normalised.length / 4) * 4, '=');
  if (typeof atob === 'function') return atob(padded);
  const globalBuffer = (globalThis as { Buffer?: { from: (input: string, enc: string) => { toString: (enc: string) => string } } }).Buffer;
  if (globalBuffer) return globalBuffer.from(padded, 'base64').toString('utf8');
  throw new Error('No base64 decoder available');
}

export async function hydrateSession(): Promise<void> {
  const token = await authStorage.getItem(TOKEN_KEY);
  setAuthState({ token, userId: userIdFromToken(token), ready: true });
}

export function currentToken(): string | null {
  return authState.token;
}

export async function saveSession(token: string): Promise<void> {
  await authStorage.setItem(TOKEN_KEY, token);
  setAuthState({ token, userId: userIdFromToken(token), ready: true });
}

export async function clearSession(): Promise<void> {
  await authStorage.removeItem(TOKEN_KEY);
  setAuthState({ token: null, userId: null, ready: true });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot(): AuthState {
  return authState;
}

/** Session state of the manual (email + password) auth flow. */
export function useAuthState(): AuthState {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** Drop-in replacement for the former Clerk hook. */
export function useAuth() {
  const state = useAuthState();
  return {
    isLoaded: state.ready,
    isSignedIn: Boolean(state.token),
    sessionId: state.userId,
    userId: state.userId,
    getToken: async (_options?: { template?: string; skipCache?: boolean }) => state.token,
    signOut: clearSession,
  };
}

/** Drop-in for the former Convex auth hook. */
export function useConvexAuth() {
  const state = useAuthState();
  return { isLoading: !state.ready, isAuthenticated: Boolean(state.token) };
}

// ============================================
// FUNCTION REFERENCES
// ============================================

export type FunctionRef = { readonly __name: string };
export type Id<T extends string = string> = T | string;

/**
 * Named references used by screens. Any depth resolves to a dotted name, for
 * example `api.calls.mutations.startCall` becomes "calls.mutations.startCall".
 * The name is looked up in ROUTES below; unknown names fail with a clear error
 * instead of crashing the screen.
 */
function makeRef(parts: string[]): any {
  return new Proxy({} as Record<string, unknown>, {
    get: (_target, property: string | symbol) => {
      if (typeof property !== 'string') return undefined;
      if (property === '__name') return parts.join('.');
      return makeRef([...parts, property]);
    },
  });
}

export const api: any = makeRef([]);

// ============================================
// REST MAPPING
// ============================================

type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

type Route = {
  method: HttpMethod;
  /** Path under /api/v1. `:key` placeholders read from the call arguments. */
  path: string;
  /** 'body' sends all arguments as the JSON body; 'query' sends them as query params. */
  args?: 'body' | 'query';
};

const ROUTES: Record<string, Route> = {
  'users.me': { method: 'GET', path: '/auth/me' },
  'users.authCheck': { method: 'GET', path: '/auth/me' },
  'users.usernameAvailable': { method: 'GET', path: '/auth/username-available', args: 'query' },
};

function fillPath(template: string, args: Record<string, unknown>): string {
  return template.replace(/:([A-Za-z0-9_]+)/g, (_match, key: string) => {
    const value = args[key];
    if (value === undefined || value === null) throw new BackendError(`Missing "${key}" for this request.`);
    return encodeURIComponent(String(value));
  });
}

async function request(route: Route, args: Record<string, unknown>): Promise<unknown> {
  if (!API_BASE) {
    throw new BackendError('Set EXPO_PUBLIC_API_URL to reach the TachiReel backend.', 'NO_BACKEND');
  }

  let url = `${API_BASE}${API_PREFIX}${fillPath(route.path, args)}`;
  const init: RequestInit = { method: route.method, headers: {} };
  const headers = init.headers as Record<string, string>;
  headers.Accept = 'application/json';
  if (authState.token) headers.Authorization = `Bearer ${authState.token}`;

  if (route.method !== 'GET' && route.method !== 'DELETE') {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(args);
  } else if (route.args === 'query') {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(args)) {
      if (value !== undefined && value !== null) params.set(key, String(value));
    }
    const query = params.toString();
    if (query) url += `?${query}`;
  }

  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    throw new BackendError(
      error instanceof Error ? `Could not reach the server: ${error.message}` : 'Could not reach the server.',
      'NETWORK_ERROR',
    );
  }

  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  const envelope = payload as { success?: boolean; data?: unknown; error?: { message?: string; code?: string } } | null;
  if (!response.ok || envelope?.success === false) {
    throw new BackendError(
      envelope?.error?.message ?? `Request failed with status ${response.status}.`,
      envelope?.error?.code ?? 'REQUEST_FAILED',
      response.status,
    );
  }

  return envelope && 'data' in envelope ? envelope.data : payload;
}

async function callByName(name: string, args?: unknown): Promise<any> {
  const route = ROUTES[name];
  if (!route) {
    throw new BackendError(
      `This feature is not connected to the backend yet (${name}).`,
      'NOT_MIGRATED',
    );
  }
  const values = (args ?? {}) as Record<string, unknown>;
  return request(route, values);
}

// ============================================
// IMPERATIVE CLIENT
// ============================================

export type BackendClient = {
  query: (fn: FunctionRef, args?: unknown) => Promise<any>;
  mutation: (fn: FunctionRef, args?: unknown) => Promise<any>;
  action: (fn: FunctionRef, args?: unknown) => Promise<any>;
  watchQuery: (fn: FunctionRef, args?: unknown) => {
    onUpdate: (callback: () => void) => () => void;
    localQueryResult: () => any;
    unsubscribe: () => void;
  };
};

function makeWatcher(fn: FunctionRef, args?: unknown) {
  let result: unknown = undefined;
  let stopped = false;
  const callbacks = new Set<() => void>();

  const run = async () => {
    try {
      result = await callByName(fn.__name, args);
    } catch (error) {
      result = undefined;
      console.warn(`[backend] ${fn.__name}: ${(error as Error).message}`);
    }
    for (const callback of callbacks) callback();
  };

  void run();
  const timer = setInterval(() => {
    if (!stopped) void run();
  }, 15_000);

  const unsubscribe = () => {
    stopped = true;
    clearInterval(timer);
    callbacks.clear();
  };

  return {
    onUpdate: (callback: () => void) => {
      callbacks.add(callback);
      if (result !== undefined) callback();
      return unsubscribe;
    },
    localQueryResult: () => result,
    unsubscribe,
  };
}

export const backend: BackendClient | null = API_BASE
  ? {
      query: (fn, args) => callByName(fn.__name, args),
      mutation: (fn, args) => callByName(fn.__name, args),
      action: (fn, args) => callByName(fn.__name, args),
      watchQuery: (fn, args) => makeWatcher(fn, args),
    }
  : null;

export function requireBackend(client: BackendClient | null): BackendClient {
  if (!client) throw new BackendError('Set EXPO_PUBLIC_API_URL in .env to use this feature.', 'NO_BACKEND');
  return client;
}

// ============================================
// REACT HOOKS
// ============================================

/** Reads one backend endpoint once per argument change. */
export function useQuery(fn: FunctionRef, args?: unknown): any {
  const skip = args === 'skip';
  const key = useMemo(() => (skip ? 'skip' : JSON.stringify(args ?? {})), [skip, args]);
  const [state, setState] = useState<{ key: string; value: unknown } | null>(null);
  const name = fn?.__name ?? '';

  useEffect(() => {
    if (skip) return;
    let active = true;
    void callByName(name, args)
      .then((value) => {
        if (active) setState({ key, value });
      })
      .catch((error: Error) => {
        if (active) {
          console.warn(`[backend] ${name}: ${error.message}`);
          setState({ key, value: undefined });
        }
      });
    return () => {
      active = false;
    };
    // `key` already encodes the arguments.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, key, skip]);

  if (skip) return undefined;
  return state && state.key === key ? state.value : undefined;
}

/** Returns an async caller for one backend endpoint. */
export function useMutation(fn: FunctionRef) {
  const name = fn?.__name ?? '';
  return useCallback((args?: unknown) => callByName(name, args), [name]);
}

export const useAction = useMutation;

/** Small helper for screens that need the raw client. */
export function useBackend(): BackendClient | null {
  return backend;
}

// ============================================
// AGE / PRIVACY HELPERS (moved from convex.ts)
// ============================================

export function isTeen(dateOfBirth: string, now = new Date()): boolean {
  const birthDate = new Date(`${dateOfBirth}T00:00:00`);
  if (Number.isNaN(birthDate.getTime()) || birthDate > now) return true;

  let age = now.getFullYear() - birthDate.getFullYear();
  const monthDifference = now.getMonth() - birthDate.getMonth();
  if (monthDifference < 0 || (monthDifference === 0 && now.getDate() < birthDate.getDate())) age -= 1;
  return age < 18;
}

export function canViewSensitiveContent(dateOfBirth: string, sensitiveContentReviewed: boolean): boolean {
  return !isTeen(dateOfBirth) && sensitiveContentReviewed;
}
