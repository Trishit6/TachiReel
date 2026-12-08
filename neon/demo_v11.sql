-- =============================================================================
-- TachiReel demo dataset migration v11
--
-- Additive and idempotent. Apply after neon/oversight_v10.sql.
--
-- Records which rows belong to a seeded demo dataset so that:
--   * re-running the seeder never duplicates content (deterministic ids), and
--   * a cleanup removes only demo-owned rows, never real user data.
--
-- The tables are service-role only: RLS is enabled with no policies and the
-- client roles are revoked. They deliberately store no credentials, e-mail
-- addresses that could be used to sign in, or private user data.
--
-- Apply with the server-only DIRECT_URL:
--   psql "$DIRECT_URL" -f neon/demo_v11.sql
-- =============================================================================

begin;

create table if not exists public.demo_seed_datasets (
  dataset text primary key check (dataset ~ '^[a-z0-9_]{3,40}$'),
  description text not null default '',
  seed_version text not null default '',
  created_at timestamptz not null default now(),
  last_seeded_at timestamptz
);

create table if not exists public.demo_seed_records (
  dataset text not null references public.demo_seed_datasets(dataset) on delete cascade,
  entity text not null check (entity ~ '^[a-z_]{3,40}$'),
  record_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (dataset, entity, record_id)
);

create index if not exists demo_seed_records_entity_idx
  on public.demo_seed_records (dataset, entity);

comment on table public.demo_seed_datasets is
  'Seeded demo datasets. Managed only by scripts/seed-demo.mjs (service role).';
comment on table public.demo_seed_records is
  'Row ids owned by a demo dataset. Cleanup deletes only these rows.';

alter table public.demo_seed_datasets enable row level security;
alter table public.demo_seed_records enable row level security;

-- No policies: clients must never read or write the demo registry. Revoke the
-- grants as well so a permissive "public schema access" grant cannot expose it.
revoke all on public.demo_seed_datasets from public;
revoke all on public.demo_seed_datasets from anonymous;
revoke all on public.demo_seed_datasets from authenticated;
revoke all on public.demo_seed_records from public;
revoke all on public.demo_seed_records from anonymous;
revoke all on public.demo_seed_records from authenticated;

commit;
