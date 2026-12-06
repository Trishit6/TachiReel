-- =============================================================================
-- TachiReel creator/community v7 (additive, idempotent)
-- Apply after perf_v6.sql.
-- Adds draft/scheduled post fields, collections, playlists, and profile pins.
-- No destructive changes.
-- =============================================================================
begin;

-- Posts: drafts/scheduling/pin metadata
alter table public.posts add column if not exists publish_status text not null default 'published';
alter table public.posts add column if not exists scheduled_for timestamptz;
alter table public.posts add column if not exists published_at timestamptz;
alter table public.posts add column if not exists is_pinned boolean not null default false;
alter table public.posts add column if not exists pinned_at timestamptz;
alter table public.posts add column if not exists description text not null default '';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'posts_publish_status_check') then
    alter table public.posts add constraint posts_publish_status_check
      check (publish_status in ('draft','scheduled','published','failed'));
  end if;
end $$;

update public.posts
set published_at = coalesce(published_at, created_at)
where publish_status = 'published' and published_at is null;

create index if not exists posts_author_publish_status_idx on public.posts(author_id, publish_status, created_at desc);
create index if not exists posts_scheduled_due_idx on public.posts(scheduled_for) where publish_status = 'scheduled';

-- Collections (saved content organization)
create table if not exists public.collections (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 60),
  is_private boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.collection_items (
  collection_id uuid not null references public.collections(id) on delete cascade,
  post_id uuid not null references public.posts(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (collection_id, post_id)
);
create index if not exists collections_owner_idx on public.collections(owner_id, created_at desc);
create index if not exists collection_items_collection_idx on public.collection_items(collection_id, created_at desc);

alter table public.collections enable row level security;
alter table public.collection_items enable row level security;

drop policy if exists "collections owner select" on public.collections;
create policy "collections owner select" on public.collections for select to authenticated using (owner_id = (select auth.uid()));
drop policy if exists "collections owner insert" on public.collections;
create policy "collections owner insert" on public.collections for insert to authenticated with check (owner_id = (select auth.uid()));
drop policy if exists "collections owner update" on public.collections;
create policy "collections owner update" on public.collections for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
drop policy if exists "collections owner delete" on public.collections;
create policy "collections owner delete" on public.collections for delete to authenticated using (owner_id = (select auth.uid()));

drop policy if exists "collection items owner select" on public.collection_items;
create policy "collection items owner select" on public.collection_items for select to authenticated
using (owner_id = (select auth.uid()) and exists (select 1 from public.collections c where c.id = collection_id and c.owner_id = (select auth.uid())));
drop policy if exists "collection items owner insert" on public.collection_items;
create policy "collection items owner insert" on public.collection_items for insert to authenticated
with check (owner_id = (select auth.uid()) and exists (select 1 from public.collections c where c.id = collection_id and c.owner_id = (select auth.uid())) and exists (select 1 from public.posts p where p.id = post_id));
drop policy if exists "collection items owner delete" on public.collection_items;
create policy "collection items owner delete" on public.collection_items for delete to authenticated using (owner_id = (select auth.uid()));

grant select, insert, update, delete on table public.collections to authenticated;
grant select, insert, delete on table public.collection_items to authenticated;

-- Reelyx playlists
create table if not exists public.playlists (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(trim(name)) between 1 and 60),
  description text not null default '',
  is_private boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.playlist_items (
  playlist_id uuid not null references public.playlists(id) on delete cascade,
  post_id uuid not null references public.posts(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  position int not null default 0,
  created_at timestamptz not null default now(),
  primary key (playlist_id, post_id)
);
create index if not exists playlists_owner_idx on public.playlists(owner_id, created_at desc);
create index if not exists playlist_items_playlist_idx on public.playlist_items(playlist_id, position asc, created_at desc);

alter table public.playlists enable row level security;
alter table public.playlist_items enable row level security;

drop policy if exists "playlists owner select" on public.playlists;
create policy "playlists owner select" on public.playlists for select to authenticated using (owner_id = (select auth.uid()));
drop policy if exists "playlists owner insert" on public.playlists;
create policy "playlists owner insert" on public.playlists for insert to authenticated with check (owner_id = (select auth.uid()));
drop policy if exists "playlists owner update" on public.playlists;
create policy "playlists owner update" on public.playlists for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
drop policy if exists "playlists owner delete" on public.playlists;
create policy "playlists owner delete" on public.playlists for delete to authenticated using (owner_id = (select auth.uid()));

drop policy if exists "playlist items owner select" on public.playlist_items;
create policy "playlist items owner select" on public.playlist_items for select to authenticated
using (owner_id = (select auth.uid()) and exists (select 1 from public.playlists p where p.id = playlist_id and p.owner_id = (select auth.uid())));
drop policy if exists "playlist items owner insert" on public.playlist_items;
create policy "playlist items owner insert" on public.playlist_items for insert to authenticated
with check (owner_id = (select auth.uid()) and exists (select 1 from public.playlists p where p.id = playlist_id and p.owner_id = (select auth.uid())) and exists (select 1 from public.posts post where post.id = post_id and post.media_type = 'video'));
drop policy if exists "playlist items owner update" on public.playlist_items;
create policy "playlist items owner update" on public.playlist_items for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
drop policy if exists "playlist items owner delete" on public.playlist_items;
create policy "playlist items owner delete" on public.playlist_items for delete to authenticated using (owner_id = (select auth.uid()));

grant select, insert, update, delete on table public.playlists to authenticated;
grant select, insert, update, delete on table public.playlist_items to authenticated;

commit;
