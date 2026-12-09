import { z } from 'zod';

// --- ApiError class (framework-agnostic) ---
export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: string, message: string, status: number, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function fail(code: string, message: string, status: number, details?: unknown): ApiError {
  return new ApiError(code, message, status, details);
}

export function ok<T>(data: T): { ok: true; data: T } {
  return { ok: true, data };
}

export function errorEnvelope(error: ApiError): {
  ok: false;
  error: { code: string; message: string; details?: unknown };
} {
  return {
    ok: false,
    error: {
      code: error.code,
      message: error.message,
      ...(error.details === undefined ? {} : { details: error.details }),
    },
  };
}

// --- Express-compatible readJson ---
// Expects req.body to be already parsed by express.json middleware
// Returns parsed data or throws ApiError
export function expressReadJson(req: express.Request, schema: z.ZodType): unknown {
  const raw = JSON.stringify(req.body);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw fail('INVALID_JSON', 'Request body must be valid JSON.', 400);
  }
  const result = schema.safeParse(parsed);
  if (!result.success) {
    throw fail('VALIDATION_ERROR', 'Request body failed validation.', 400, result.error.issues);
  }
  return result.data;
}

// --- Express-compatible readQuery ---
// Parses req.query from URL search params
export function expressReadQuery(req: express.Request, schema: z.ZodType): unknown {
  const input: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(req.query)) {
    input[key] = value;
  }
  const result = schema.safeParse(input);
  if (!result.success) {
    throw fail('VALIDATION_ERROR', 'Query parameters failed validation.', 400, result.error.issues);
  }
  return result.data;
}

// --- Pagination schema (shared) ---
export const paginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});

export type Pagination = z.output<typeof paginationSchema>;

export function pageInfo(pagination: Pagination, returned: number): {
  limit: number;
  offset: number;
  returned: number;
  next_offset: number | null;
} {
  return {
    limit: pagination.limit,
    offset: pagination.offset,
    returned,
    next_offset:
      returned === pagination.limit ? pagination.offset + pagination.limit : null,
  };
}

// --- parseRows (framework-agnostic) ---
export function parseRows<S extends z.ZodType>(rows: readonly unknown[], schema: S): z.output<S>[] {
  return rows.map((row) => {
    const result = schema.safeParse(row);
    if (!result.success) {
      throw fail('INTERNAL_ERROR', 'Database response did not match the expected shape.', 500);
    }
    return result.data;
  });
}

// --- Types ---
export type AuthUser = {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
  emailVerified: boolean;
  username: string | null;
  display_name: string | null;
  is_minor: boolean;
  account_status: string;
  guardian_consent_status: string;
};

export type AdminAccess = {
  user_id: string;
  role: string;
  permissions: string[];
  display_name: string | null;
  username: string | null;
  avatar_url: string | null;
  email: string;
};

export type AppEnv = {
  Variables: {
    user?: AuthUser;
    adminAccess?: AdminAccess;
    requestId?: string;
  };
}

// --- Hono-compatible readJson (kept for reference/backward compat) ---
// Express apps should use expressReadJson instead
export async function readJson(_c: unknown, schema: z.ZodType): Promise<z.output<typeof schema>> {
  throw new Error('readJson is Hono-specific; use expressReadJson for Express apps');
}

// --- Hono-compatible readQuery (kept for reference/backward compat) ---
// Express apps should use expressReadQuery instead
export function readQuery(_c: unknown, schema: z.ZodType): z.output<typeof schema> {
  throw new Error('readQuery is Hono-specific; use expressReadQuery for Express apps');
}