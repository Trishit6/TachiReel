-- Local-only assertions for neon/features_v3.sql. Run by
-- `npm run verify:rbac` after the RBAC harness. Never run against production:
-- it creates posts, comments, likes and notification receipts.

\set member    '44444444-4444-4444-4444-444444444444'
\set bootstrap '11111111-1111-1111-1111-111111111111'

-- The RBAC harness changes role state near the end; restore the bootstrap
-- account for the community-overview assertion.
update public.admin_roles set is_active = true where user_id = :'bootstrap';

-- -----------------------------------------------------------------------------
-- Fixtures: one safe photo and one safe Reelyx video owned by the member.
-- -----------------------------------------------------------------------------
insert into public.posts (id, author_id, caption, media_type, media_key, visibility, sensitive_review_status, topic)
values (
  'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1',
  :'member',
  'A calm #SlowMorning ritual',
  'photo',
  'member/feature-photo.jpg',
  'public',
  'safe',
  'Wellness'
)
on conflict (id) do update set
  caption = excluded.caption,
  topic = excluded.topic,
  visibility = excluded.visibility,
  sensitive_review_status = excluded.sensitive_review_status;

insert into public.posts (id, author_id, caption, media_type, media_key, visibility, sensitive_review_status)
values (
  'a2a2a2a2-a2a2-a2a2-a2a2-a2a2a2a2a2a2',
  :'member',
  'A short Reelyx #SlowMorning',
  'video',
  'member/feature-video.mp4',
  'public',
  'safe'
)
on conflict (id) do update set
  caption = excluded.caption,
  visibility = excluded.visibility,
  sensitive_review_status = excluded.sensitive_review_status;

do $$
declare
  v_tags integer;
begin
  select count(*) into v_tags
  from public.hashtags
  where tag in ('slowmorning', 'wellness');
  if v_tags < 2 then
    raise exception 'FAIL: caption/topic hashtags were not extracted';
  end if;
  if not exists (
    select 1 from public.post_hashtags ph
    where ph.post_id = 'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1'
      and ph.tag = 'slowmorning'
  ) then
    raise exception 'FAIL: post_hashtags was not populated';
  end if;
  raise notice 'PASS: hashtags are extracted and linked to posts';
end
$$;

-- -----------------------------------------------------------------------------
-- Replies
-- -----------------------------------------------------------------------------
insert into public.comments (id, post_id, author_id, body)
values (
  'b1b1b1b1-b1b1-b1b1-b1b1-b1b1b1b1b1b1',
  'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1',
  :'bootstrap',
  'This is the top-level comment.'
)
on conflict (id) do nothing;

insert into public.comments (id, post_id, author_id, body, parent_id)
values (
  'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2',
  'a1a1a1a1-a1a1-a1a1-a1a1-a1a1a1a1a1a1',
  :'member',
  'This is a threaded reply.',
  'b1b1b1b1-b1b1-b1b1-b1b1-b1b1b1b1b1b1'
)
on conflict (id) do nothing;

do $$
declare
  v_parent uuid;
begin
  select parent_id into v_parent
  from public.comments
  where id = 'b2b2b2b2-b2b2-b2b2-b2b2-b2b2b2b2b2b2';
  if v_parent is distinct from 'b1b1b1b1-b1b1-b1b1-b1b1-b1b1b1b1b1b1'::uuid then
    raise exception 'FAIL: reply parent was not stored';
  end if;
  raise notice 'PASS: comment replies store their parent';
end
$$;

do $$
begin
  begin
    insert into public.comments (post_id, author_id, body, parent_id)
    values (
      'a2a2a2a2-a2a2-a2a2-a2a2-a2a2a2a2a2a2',
      '44444444-4444-4444-4444-444444444444',
      'This reply points at the wrong post.',
      'b1b1b1b1-b1b1-b1b1-b1b1-b1b1b1b1b1b1'
    );
    raise exception 'FAIL: cross-post reply was accepted';
  exception when others then
    if sqlerrm like 'FAIL:%' then raise; end if;
    raise notice 'PASS: replies cannot cross posts';
  end;
end
$$;

-- -----------------------------------------------------------------------------
-- Search RPCs (run as the member so RLS applies)
-- -----------------------------------------------------------------------------
set role authenticated;
set request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444';

do $$
declare
  v_posts integer;
  v_people integer;
  v_hashtag_posts integer;
begin
  select count(*) into v_posts from public.search_posts('slowmorning', 10, 0);
  if v_posts < 1 then
    raise exception 'FAIL: search_posts did not find a caption match';
  end if;

  select count(*) into v_hashtag_posts from public.search_posts('#slowmorning', 10, 0);
  if v_hashtag_posts < 1 then
    raise exception 'FAIL: search_posts did not use indexed hashtags';
  end if;

  select count(*) into v_people from public.search_people('member', 10, 0);
  if v_people < 1 then
    raise exception 'FAIL: search_people did not find the member';
  end if;

  raise notice 'PASS: post, hashtag and people search run against PostgreSQL';
end
$$;

-- -----------------------------------------------------------------------------
-- Reelyx view/share metrics (same viewer/day counts once)
-- -----------------------------------------------------------------------------
do $$
declare
  v_views bigint;
  v_shares bigint;
begin
  perform public.record_reelyx_view('a2a2a2a2-a2a2-a2a2-a2a2-a2a2a2a2a2a2');
  perform public.record_reelyx_view('a2a2a2a2-a2a2-a2a2-a2a2-a2a2a2a2a2a2');
  perform public.record_reelyx_share('a2a2a2a2-a2a2-a2a2-a2a2-a2a2a2a2a2a2');
  select view_count, share_count into v_views, v_shares
  from public.get_reelyx_metrics(array['a2a2a2a2-a2a2-a2a2-a2a2-a2a2a2a2a2a2'::uuid])
  limit 1;
  if v_views <> 1 then
    raise exception 'FAIL: repeat views in one day were counted twice (%).', v_views;
  end if;
  if v_shares <> 1 then
    raise exception 'FAIL: Reelyx share was not recorded.';
  end if;
  raise notice 'PASS: Reelyx views are de-duplicated per day and shares are recorded';
end
$$;

-- -----------------------------------------------------------------------------
-- Durable notification read receipts
-- -----------------------------------------------------------------------------
reset role;

insert into public.post_likes (post_id, user_id)
values ('a2a2a2a2-a2a2-a2a2-a2a2-a2a2a2a2a2a2', :'bootstrap')
on conflict do nothing;

set role authenticated;
set request.jwt.claim.sub = '44444444-4444-4444-4444-444444444444';

do $$
declare
  v_key text;
  v_read boolean;
begin
  select n.notification_id into v_key
  from public.get_my_notifications() n
  where n.notification_type = 'like'
  limit 1;
  if v_key is null then
    raise exception 'FAIL: like notification was not generated';
  end if;

  perform public.mark_notifications_read(array[v_key]);
  select n.is_read into v_read
  from public.get_my_notifications() n
  where n.notification_id = v_key;
  if not coalesce(v_read, false) then
    raise exception 'FAIL: notification read receipt did not persist';
  end if;

  raise notice 'PASS: notification read state is stored in PostgreSQL';
end
$$;

reset role;

-- -----------------------------------------------------------------------------
-- Admin community overview
-- -----------------------------------------------------------------------------
set role authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';

do $$
declare
  v_result jsonb;
begin
  v_result := public.admin_community_overview();
  if not (v_result ? 'suspended_accounts')
     or not (v_result ? 'pending_follow_requests')
     or not (v_result ? 'recent_blocks')
     or not (v_result ? 'recent_warnings') then
    raise exception 'FAIL: community overview payload is incomplete';
  end if;
  raise notice 'PASS: admin community overview returns live aggregates';
end
$$;

reset role;
