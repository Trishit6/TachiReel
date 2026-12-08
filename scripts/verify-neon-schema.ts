import 'dotenv/config';
import pg from 'pg';
import { getTableConfig, isPgEnum, type PgTable } from 'drizzle-orm/pg-core';
import * as schema from '../server/db/schema';

type ExpectedObject = {
  name: string;
  labels?: string[];
  foreignKeys: string[];
  uniqueIndexes: string[];
  primaryKeys: string[];
};

type CheckResult = {
  status: 'PASS' | 'FAIL';
  label: string;
  expected: number;
  found: number;
  missing: string[];
};

type NameRow = { name: string };
type EnumRow = { name: string; labels: string[] | null };

function collectExpected(): { tables: ExpectedObject[]; enums: ExpectedObject[] } {
  const tables: ExpectedObject[] = [];
  const enums: ExpectedObject[] = [];
  for (const value of Object.values(schema)) {
    if (isPgEnum(value)) {
      enums.push({
        name: value.enumName,
        labels: [...value.enumValues],
        foreignKeys: [],
        uniqueIndexes: [],
        primaryKeys: [],
      });
      continue;
    }
    try {
      const config = getTableConfig(value as PgTable);
      tables.push({
        name: config.name,
        foreignKeys: config.foreignKeys.map((foreignKey) => foreignKey.getName()),
        uniqueIndexes: config.indexes
          .filter((index) => index.config.unique && index.config.name)
          .map((index) => index.config.name)
          .filter((name): name is string => typeof name === 'string' && name.length > 0),
        primaryKeys: config.primaryKeys.map((primaryKey) => primaryKey.getName()),
      });
    } catch {
      continue;
    }
  }
  return { tables, enums };
}

function pad(value: string, width: number): string {
  return value.length >= width ? value : value.padEnd(width, ' ');
}

function result(label: string, expected: string[], found: Set<string>): CheckResult {
  const missing = expected.filter((name) => !found.has(name));
  return {
    status: missing.length === 0 ? 'PASS' : 'FAIL',
    label,
    expected: expected.length,
    found: expected.length - missing.length,
    missing,
  };
}

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    console.error('DATABASE_URL is not set. Configure the Neon connection string in .env, then rerun.');
    process.exitCode = 1;
    return;
  }

  const { tables, enums } = collectExpected();
  const pool = new pg.Pool({ connectionString: databaseUrl });
  let client: pg.PoolClient | undefined;
  let inTransaction = false;

  try {
    client = await pool.connect();
    await client.query('BEGIN READ ONLY');
    inTransaction = true;

    const tableRows = await client.query<NameRow>(
      "select table_name as name from information_schema.tables where table_schema = 'public'",
    );
    const enumRows = await client.query<EnumRow>(
      `select t.typname as name, array_agg(e.enumlabel order by e.enumsortorder) as labels
         from pg_type t
         join pg_namespace n on n.oid = t.typnamespace
         join pg_enum e on e.enumtypid = t.oid
        where n.nspname = 'public'
        group by t.typname`,
    );
    const fkRows = await client.query<NameRow>(
      `select c.conname as name
         from pg_constraint c
         join pg_namespace n on n.oid = c.connamespace
        where n.nspname = 'public' and c.contype = 'f'`,
    );
    const uniqueRows = await client.query<NameRow>(
      `select c.relname as name
         from pg_index i
         join pg_class c on c.oid = i.indexrelid
         join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and i.indisunique`,
    );
    const pkRows = await client.query<NameRow>(
      `select c.conname as name
         from pg_constraint c
         join pg_namespace n on n.oid = c.connamespace
        where n.nspname = 'public' and c.contype = 'p'`,
    );

    const presentTables = new Set(tableRows.rows.map((row) => row.name));
    const presentFks = new Set(fkRows.rows.map((row) => row.name));
    const presentUniques = new Set(uniqueRows.rows.map((row) => row.name));
    const presentPks = new Set(pkRows.rows.map((row) => row.name));
    const presentEnums = new Map(
      enumRows.rows.map((row) => [row.name, new Set(row.labels ?? [])] as const),
    );

    const checks: CheckResult[] = [
      result('Drizzle tables', tables.map((table) => table.name), presentTables),
      result(
        'Foreign key constraints',
        tables.flatMap((table) => table.foreignKeys),
        presentFks,
      ),
      result(
        'Unique indexes',
        tables.flatMap((table) => table.uniqueIndexes),
        presentUniques,
      ),
      result(
        'Primary key constraints',
        tables.flatMap((table) => table.primaryKeys),
        presentPks,
      ),
      result(
        'Generated enums',
        enums.map((item) => item.name),
        new Set(presentEnums.keys()),
      ),
    ];

    const enumLabelFailures: string[] = [];
    for (const item of enums) {
      const labels = presentEnums.get(item.name);
      const expected = item.labels ?? [];
      if (!labels || expected.some((label) => !labels.has(label)) || labels.size !== expected.length) {
        enumLabelFailures.push(item.name);
      }
    }
    checks.push({
      status: enumLabelFailures.length === 0 ? 'PASS' : 'FAIL',
      label: 'Enum labels',
      expected: enums.reduce((total, item) => total + (item.labels?.length ?? 0), 0),
      found: enums.reduce((total, item) => {
        const labels = presentEnums.get(item.name);
        return total + (item.labels ?? []).filter((label) => labels?.has(label)).length;
      }, 0),
      missing: enumLabelFailures,
    });

    await client.query('COMMIT');
    inTransaction = false;

    console.log('TachiReel Neon schema verification (read-only)');
    console.log('target: <redacted>');
    console.log(
      `${pad('STATUS', 7)} ${pad('CHECK', 25)} ${pad('EXPECTED', 10)} ${pad('FOUND', 7)} MISSING`,
    );
    for (const check of checks) {
      console.log(
        `${pad(check.status, 7)} ${pad(check.label, 25)} ${pad(String(check.expected), 10)} ${pad(String(check.found), 7)} ${check.missing.join(', ') || '-'}`,
      );
    }

    if (checks.some((check) => check.status === 'FAIL')) {
      console.error('Schema verification FAILED. Apply the generated migrations with DIRECT_URL and rerun.');
      process.exitCode = 1;
    } else {
      console.log('Schema verification passed.');
    }
  } catch (error) {
    if (client && inTransaction) {
      try {
        await client.query('ROLLBACK');
      } catch {
        console.error('Could not roll back the read-only transaction.');
      }
    }
    console.error(
      `Schema verification failed (${error instanceof Error ? error.name : 'UnknownError'}). Check DATABASE_URL and server logs.`,
    );
    process.exitCode = 1;
  } finally {
    client?.release();
    try {
      await pool.end();
    } catch {
      console.error('Could not close the database pool cleanly.');
    }
  }
}

void main();
