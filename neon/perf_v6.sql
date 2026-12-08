-- =============================================================================
-- TachiReel performance + playback preferences migration v6
-- Additive and idempotent. Apply after privacy_v5.sql.
-- Adds user playback settings and query-pattern indexes.
-- =============================================================================
begin;

create table if not exists public.user_settings (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  playback_prefs jsonb not null default '{"volume":0.8,"muted":true,"autoplay":true,"dataSaver":false,"captions":false}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.user_settings enable row level security;

drop policy if exists "user settings owner select" on public.user_settings;
create policy "user settings owner select" on public.user_settings
for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists "user settings owner insert" on public.user_settings;
create policy "user settings owner insert" on public.user_settings
for insert to authenticated with check (user_id = (select auth.uid()));

drop policy if exists "user settings owner update" on public.user_settings;
create policy "user settings owner update" on public.user_settings
for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

grant select, insert, update on table public.user_settings to authenticated;

-- Feed/profile lookups: newest-first visible posts by author/media type.
create index if not exists posts_author_created_idx
  on public.posts(author_id, created_at desc);

create index if not exists posts_media_review_created_idx
  on public.posts(media_type, sensitive_review_status, created_at desc);

-- Reelyx/feed interactions.
create index if not exists post_likes_post_user_idx on public.post_likes(post_id, user_id);
create index if not exists saved_posts_user_post_idx on public.saved_posts(user_id, post_id);

-- post_views gained a `viewed_at` timestamp in some deployments and a
-- `viewed_on` date in features_v3. Index whichever column this database has so
-- the migration is safe on fresh and upgraded schemas alike.
do $$
begin
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'post_views' and column_name = 'viewed_at'
  ) then
    execute 'create index if not exists post_views_post_viewed_idx on public.post_views(post_id, viewed_at desc)';
  elsif exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'post_views' and column_name = 'viewed_on'
  ) then
    execute 'create index if not exists post_views_post_viewed_idx on public.post_views(post_id, viewed_on desc)';
  end if;
end
$$;

-- Comments thread loading.
create index if not exists comments_post_created_asc_idx on public.comments(post_id, created_at asc);

-- Messaging/inbox.
create index if not exists conversation_members_user_idx on public.conversation_members(user_id, conversation_id);
create index if not exists messages_conversation_created_idx on public.messages(conversation_id, created_at asc);

-- Follow graph.
create index if not exists follows_followed_status_idx on public.follows(followed_id, status);
create index if not exists follows_follower_status_idx on public.follows(follower_id, status);

commit;
