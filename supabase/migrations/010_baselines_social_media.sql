-- eKelas Usahawan phase 2: approximate baselines, monthly updates with sales channels, social media snapshots
-- Run after 009_dashboard_v2.sql. Idempotent. Adds columns, a private storage bucket and functions; no data is removed.
--
-- Owner decisions (20 Nov 2026):
-- * Baselines are captured at first sign-up and may be rough estimates ("about how much...").
-- * Participants or their mentor/admin may enter the baseline and monthly updates; who entered each record is stored
--   by the database (it cannot be chosen by the browser).
-- * Social media: TikTok, Instagram and Facebook. One monthly account snapshot per platform with a screenshot of the
--   app's insights, every month. Mentors verify or query each snapshot. Verified screenshots are deleted after 90 days
--   (the numbers are kept). Engagement rate = engagements / views (or reach) x 100 for the month. Engagements / followers was
--   rejected because it exceeds 100% on TikTok, where most views come from non-followers.

-- 1. Baseline and monthly-update fields --------------------------------------------------------------
alter table public.m_participants
  add column if not exists baseline_customers integer,
  add column if not exists baseline_online_sales numeric(12,2),
  add column if not exists baseline_channels text[] not null default '{}',
  add column if not exists baseline_entered_by uuid references public.m_memberships(user_id) on delete set null,
  add column if not exists baseline_entered_at timestamptz;

alter table public.m_business_checkins
  add column if not exists online_sales numeric(12,2),
  add column if not exists sales_channels text[] not null default '{}',
  add column if not exists entered_by uuid references public.m_memberships(user_id) on delete set null,
  add column if not exists entered_role text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'm_participants_phase2_check') then
    alter table public.m_participants add constraint m_participants_phase2_check check (
      (baseline_customers is null or baseline_customers >= 0)
      and (baseline_online_sales is null or baseline_online_sales >= 0)
      and coalesce(array_length(baseline_channels, 1), 0) <= 15);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'm_business_checkins_phase2_check') then
    alter table public.m_business_checkins add constraint m_business_checkins_phase2_check check (
      (online_sales is null or online_sales >= 0)
      and coalesce(array_length(sales_channels, 1), 0) <= 15);
  end if;
end
$$;

-- The database records who entered or last changed each monthly update.
create or replace function public.m_stamp_checkin_author()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.entered_by := (select auth.uid());
  new.entered_role := public.m_current_role()::text;
  return new;
end;
$$;

drop trigger if exists m_business_checkins_author on public.m_business_checkins;
create trigger m_business_checkins_author before insert or update on public.m_business_checkins
for each row execute function public.m_stamp_checkin_author();

-- 2. Social media snapshots ---------------------------------------------------------------------------
alter table public.m_social_snapshots
  add column if not exists post_links text[] not null default '{}',
  add column if not exists status text not null default 'submitted',
  add column if not exists review_note text,
  add column if not exists is_baseline boolean not null default false,
  add column if not exists entered_by uuid references public.m_memberships(user_id) on delete set null,
  add column if not exists screenshot_deleted_at timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'm_social_snapshots_status_check') then
    alter table public.m_social_snapshots add constraint m_social_snapshots_status_check
      check (status in ('submitted', 'verified', 'queried') and coalesce(array_length(post_links, 1), 0) <= 10);
  end if;
end
$$;

create unique index if not exists m_social_accounts_one_active_per_platform
  on public.m_social_accounts(participant_id, platform) where active;

-- Writes go through the functions below so verification fields cannot be set by participants.
drop policy if exists m_social_accounts_insert on public.m_social_accounts;
drop policy if exists m_social_accounts_update on public.m_social_accounts;
drop policy if exists m_social_snapshots_insert on public.m_social_snapshots;
drop policy if exists m_social_snapshots_update on public.m_social_snapshots;
revoke insert, update on table public.m_social_accounts from authenticated;
revoke insert, update on table public.m_social_snapshots from authenticated;

-- True when the caller may act for this participant: the participant themself, an admin, or their mentor.
create or replace function public.m_can_act_for_participant(target_participant uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select target_participant is not null and (
    target_participant = public.m_participant_id()
    or (public.m_current_role() in ('admin'::public.m_role, 'mentor'::public.m_role) and public.m_can_access_participant(target_participant)))
$$;

-- Storage folder check: evidence files live under "<participant id>/...".
create or replace function public.m_can_use_evidence_folder(folder text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case when folder ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    then public.m_can_act_for_participant(folder::uuid) else false end
$$;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('m-social-evidence', 'm-social-evidence', false, 1048576, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists m_social_evidence_select on storage.objects;
create policy m_social_evidence_select on storage.objects for select to authenticated
using (bucket_id = 'm-social-evidence' and public.m_can_use_evidence_folder((storage.foldername(name))[1]));
drop policy if exists m_social_evidence_insert on storage.objects;
create policy m_social_evidence_insert on storage.objects for insert to authenticated
with check (bucket_id = 'm-social-evidence' and public.m_can_use_evidence_folder((storage.foldername(name))[1]));
drop policy if exists m_social_evidence_update on storage.objects;
create policy m_social_evidence_update on storage.objects for update to authenticated
using (bucket_id = 'm-social-evidence' and public.m_can_use_evidence_folder((storage.foldername(name))[1]))
with check (bucket_id = 'm-social-evidence' and public.m_can_use_evidence_folder((storage.foldername(name))[1]));
drop policy if exists m_social_evidence_delete on storage.objects;
create policy m_social_evidence_delete on storage.objects for delete to authenticated
using (bucket_id = 'm-social-evidence' and public.m_can_use_evidence_folder((storage.foldername(name))[1]));

-- 3. Saving the sign-up baseline (participant, or their mentor/admin on their behalf) -------------------
create or replace function public.m_save_business_profile_v2(target_participant uuid, details jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  participant_uuid uuid := coalesce(target_participant, public.m_participant_id());
  sales numeric; costs numeric; online numeric; employees integer; customers integer; person_age integer;
  channels text[];
begin
  if not public.m_can_act_for_participant(participant_uuid) then raise exception 'You cannot edit this participant''s profile.'; end if;
  if char_length(btrim(coalesce(details->>'business_name', ''))) < 2 then raise exception 'Business name is required.'; end if;
  if char_length(btrim(coalesce(details->>'business_description', ''))) < 10 then raise exception 'Add a short description of the business.'; end if;
  if nullif(btrim(coalesce(details->>'sector', '')), '') is null then raise exception 'Add the business sector.'; end if;
  if nullif(btrim(coalesce(details->>'state', '')), '') is null then raise exception 'Add the state.'; end if;
  if nullif(details->>'baseline_month', '') is null then raise exception 'Choose the month before joining.'; end if;
  sales := nullif(details->>'baseline_sales', '')::numeric;
  costs := nullif(details->>'baseline_costs', '')::numeric;
  if sales is null or costs is null then raise exception 'Add rough monthly sales and costs. An estimate is fine.'; end if;
  if sales < 0 or costs < 0 then raise exception 'Sales and costs cannot be negative.'; end if;
  employees := nullif(details->>'employee_count', '')::integer;
  if employees is null or employees < 0 then raise exception 'Add the number of employees (0 if none).'; end if;
  customers := nullif(details->>'baseline_customers', '')::integer;
  if customers is not null and customers < 0 then raise exception 'Customers cannot be negative.'; end if;
  online := nullif(details->>'baseline_online_sales', '')::numeric;
  if online is not null and (online < 0 or online > sales) then raise exception 'Online sales should be between 0 and total sales.'; end if;
  person_age := nullif(details->>'age', '')::integer;
  if person_age is not null and (person_age < 15 or person_age > 100) then raise exception 'Enter a valid age.'; end if;
  channels := coalesce(array(select left(btrim(value), 60) from jsonb_array_elements_text(coalesce(details->'baseline_channels', '[]'::jsonb)) as value
                             where btrim(value) <> '' limit 15), '{}');

  update public.m_participants
  set business_name = btrim(details->>'business_name'),
      business_description = btrim(details->>'business_description'),
      sector = btrim(details->>'sector'),
      phone = nullif(btrim(coalesce(details->>'phone', '')), ''),
      state = btrim(details->>'state'),
      gender = nullif(btrim(coalesce(details->>'gender', '')), ''),
      age = person_age,
      goal = nullif(btrim(coalesce(details->>'goal', '')), ''),
      baseline_month = date_trunc('month', (details->>'baseline_month')::date)::date,
      baseline_sales = sales,
      baseline_operating_costs = costs,
      baseline_profit = coalesce(nullif(details->>'baseline_profit', '')::numeric, sales - costs),
      employee_count = employees,
      baseline_customers = customers,
      baseline_online_sales = online,
      baseline_channels = channels,
      business_started_on = nullif(details->>'business_started_on', '')::date,
      registration_status = nullif(btrim(coalesce(details->>'registration_status', '')), ''),
      avatar_path = coalesce(nullif(btrim(coalesce(details->>'avatar_path', '')), ''), avatar_path),
      baseline_entered_by = (select auth.uid()),
      baseline_entered_at = now(),
      onboarding_completed_at = coalesce(onboarding_completed_at, now())
  where id = participant_uuid;
  return participant_uuid;
end;
$$;

-- 4. Saving and reviewing social media snapshots --------------------------------------------------------
create or replace function public.m_save_social_snapshot(target_participant uuid, details jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  participant_uuid uuid := coalesce(target_participant, public.m_participant_id());
  caller_role public.m_role := public.m_current_role();
  platform_name text := lower(btrim(coalesce(details->>'platform', '')));
  platform_label text := case lower(btrim(coalesce(details->>'platform', ''))) when 'tiktok' then 'TikTok' when 'instagram' then 'Instagram' else 'Facebook' end;
  account_handle text := btrim(coalesce(details->>'handle', ''));
  report_month date;
  shot text := nullif(btrim(coalesce(details->>'screenshot_path', '')), '');
  account_uuid uuid;
  existing public.m_social_snapshots%rowtype;
  baseline_flag boolean;
  snapshot_uuid uuid;
  links text[];
begin
  if not public.m_can_act_for_participant(participant_uuid) then raise exception 'You cannot update this participant''s social media.'; end if;
  if platform_name not in ('tiktok', 'instagram', 'facebook') then raise exception 'Choose TikTok, Instagram or Facebook.'; end if;
  if not coalesce((details->>'consent')::boolean, false) then raise exception 'Consent is needed before social media figures are recorded.'; end if;
  if char_length(account_handle) < 2 then raise exception 'Add the % account name or link.', platform_label; end if;
  if nullif(details->>'reporting_month', '') is null then raise exception 'Choose the month.'; end if;
  report_month := date_trunc('month', (details->>'reporting_month')::date)::date;
  if nullif(details->>'followers', '') is null or (details->>'followers')::integer < 0 then raise exception 'Add the % follower count.', platform_label; end if;
  if shot is not null and split_part(shot, '/', 1) <> participant_uuid::text then raise exception 'The screenshot was saved in the wrong place. Upload it again.'; end if;
  links := coalesce(array(select left(btrim(value), 500) from jsonb_array_elements_text(coalesce(details->'post_links', '[]'::jsonb)) as value
                          where btrim(value) ~* '^https?://' limit 10), '{}');

  select id into account_uuid from public.m_social_accounts
  where participant_id = participant_uuid and platform = platform_name and active;
  if account_uuid is null then
    insert into public.m_social_accounts(participant_id, platform, handle, profile_url, baseline_month, consent_confirmed)
    values (participant_uuid, platform_name, left(account_handle, 200), nullif(left(btrim(coalesce(details->>'profile_url', '')), 500), ''), report_month, true)
    returning id into account_uuid;
  else
    update public.m_social_accounts
    set handle = left(account_handle, 200),
        profile_url = coalesce(nullif(left(btrim(coalesce(details->>'profile_url', '')), 500), ''), profile_url),
        consent_confirmed = true, updated_at = now()
    where id = account_uuid;
  end if;

  select * into existing from public.m_social_snapshots where account_id = account_uuid and reporting_month = report_month;
  if shot is null and (existing.id is null or existing.screenshot_path is null) then
    raise exception 'Add a screenshot of the % insights for this month.', platform_label;
  end if;
  -- The first snapshot for an account (or one explicitly marked at sign-up) is its baseline.
  baseline_flag := coalesce((details->>'is_baseline')::boolean, false) or coalesce(existing.is_baseline, false)
    or not exists(select 1 from public.m_social_snapshots where account_id = account_uuid and is_baseline and reporting_month <> report_month);

  insert into public.m_social_snapshots as snap(account_id, reporting_month, followers, posts_published, views, engagements,
    post_links, tagged_posts, screenshot_path, source, status, review_note, verified_by, verified_at, is_baseline, entered_by)
  values (account_uuid, report_month, (details->>'followers')::integer,
    nullif(details->>'posts', '')::integer, nullif(details->>'views', '')::integer, nullif(details->>'engagements', '')::integer,
    links, cardinality(links), shot, case when caller_role = 'participant'::public.m_role then 'participant' when caller_role = 'mentor'::public.m_role then 'mentor' else 'admin' end,
    'submitted', null, null, null, baseline_flag, (select auth.uid()))
  on conflict (account_id, reporting_month) do update
  set followers = excluded.followers, posts_published = excluded.posts_published, views = excluded.views,
      engagements = excluded.engagements, post_links = excluded.post_links, tagged_posts = excluded.tagged_posts,
      screenshot_path = coalesce(excluded.screenshot_path, snap.screenshot_path),
      screenshot_deleted_at = null, source = excluded.source, status = 'submitted', review_note = null,
      verified_by = null, verified_at = null, is_baseline = excluded.is_baseline, entered_by = excluded.entered_by, updated_at = now()
  returning id into snapshot_uuid;

  if baseline_flag then
    update public.m_social_snapshots set is_baseline = false where account_id = account_uuid and id <> snapshot_uuid and is_baseline;
    update public.m_social_accounts set baseline_month = report_month where id = account_uuid;
  end if;
  return snapshot_uuid;
end;
$$;

create or replace function public.m_review_social_snapshot(target_snapshot uuid, decision text, note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_participant uuid;
begin
  select account.participant_id into owner_participant
  from public.m_social_snapshots snapshot join public.m_social_accounts account on account.id = snapshot.account_id
  where snapshot.id = target_snapshot;
  if owner_participant is null then raise exception 'Social media update not found.'; end if;
  if not (public.m_current_role() in ('admin'::public.m_role, 'mentor'::public.m_role) and public.m_can_access_participant(owner_participant)) then
    raise exception 'Only the participant''s mentor or an administrator can review this update.';
  end if;
  if decision not in ('verified', 'queried') then raise exception 'Choose verify or query.'; end if;
  if decision = 'queried' and char_length(btrim(coalesce(note, ''))) < 3 then raise exception 'Add a short note so the participant knows what to check.'; end if;
  update public.m_social_snapshots
  set status = decision,
      review_note = nullif(btrim(coalesce(note, '')), ''),
      verified_by = case when decision = 'verified' then (select auth.uid()) end,
      verified_at = case when decision = 'verified' then now() end,
      updated_at = now()
  where id = target_snapshot;
end;
$$;

-- Verified screenshots older than 90 days (admin clean-up). The browser deletes the files with the storage API,
-- then marks them deleted here, because deleting storage rows in SQL would leave the files behind.
create or replace function public.m_expired_social_screenshots()
returns table(snapshot_id uuid, screenshot_path text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.m_is_admin() then raise exception 'Only an administrator can clear screenshots.'; end if;
  return query
  select s.id, s.screenshot_path from public.m_social_snapshots s
  where s.status = 'verified' and s.verified_at < now() - interval '90 days' and s.screenshot_path is not null
  order by s.verified_at limit 500;
end;
$$;

create or replace function public.m_mark_screenshots_deleted(target_snapshots uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  changed integer;
begin
  if not public.m_is_admin() then raise exception 'Only an administrator can clear screenshots.'; end if;
  update public.m_social_snapshots
  set screenshot_path = null, screenshot_deleted_at = now(), updated_at = now()
  where id = any(target_snapshots) and status = 'verified' and verified_at < now() - interval '90 days';
  get diagnostics changed = row_count;
  return changed;
end;
$$;

-- 5. Social media and online-sales statistics for the dashboard -----------------------------------------
create or replace function public.m_dashboard_social(
  target_programme uuid default null,
  target_cohort uuid default null,
  target_state text default null,
  target_month date default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  caller_role public.m_role := public.m_current_role();
  min_group constant integer := 3;
  month_start date := date_trunc('month', coalesce(target_month, (date_trunc('month', now()) - interval '1 month')::date))::date;
  month_end date := (date_trunc('month', coalesce(target_month, (date_trunc('month', now()) - interval '1 month')::date)) + interval '1 month')::date;
  stakeholder boolean;
  result jsonb;
begin
  if caller_role is null or caller_role not in ('admin'::public.m_role, 'mentor'::public.m_role, 'stakeholder'::public.m_role) then
    raise exception 'Only active programme staff can view dashboard statistics.';
  end if;
  stakeholder := caller_role = 'stakeholder'::public.m_role;

  with filtered as (
    select p.*
    from public.m_participants p
    left join public.m_cohorts cohort on cohort.id = p.cohort_id
    where p.active
      and (caller_role = 'admin'::public.m_role
        or (caller_role = 'mentor'::public.m_role and p.mentor_user_id = caller)
        or (caller_role = 'stakeholder'::public.m_role and exists(
              select 1 from public.m_cohort_access access where access.user_id = caller and access.cohort_id = p.cohort_id)))
      and (target_programme is null or cohort.programme_id = target_programme)
      and (target_cohort is null or p.cohort_id = target_cohort)
      and (target_state is null or p.state = target_state)
  ),
  accounts as (
    select a.* from public.m_social_accounts a join filtered f on f.id = a.participant_id where a.active
  ),
  snaps as (
    select s.*, a.participant_id, a.platform from public.m_social_snapshots s join accounts a on a.id = s.account_id
    where s.reporting_month < month_end
  ),
  baseline as (select distinct on (account_id) * from snaps where is_baseline order by account_id, reporting_month),
  latest as (select distinct on (account_id) * from snaps order by account_id, reporting_month desc),
  growth as (
    select l.account_id, l.platform, (l.followers - b.followers)::numeric / b.followers * 100 as pct
    from latest l join baseline b on b.account_id = l.account_id
    where l.reporting_month > b.reporting_month and b.followers > 0 and l.followers is not null
  ),
  this_month as (select * from snaps where reporting_month = month_start),
  months as (select generate_series(month_start - interval '11 months', month_start::timestamp, interval '1 month')::date as m),
  series as (
    select months.m, count(s.id) as snapshots, count(distinct s.participant_id) as participants,
      sum(s.engagements) as engagements, sum(s.posts_published) as posts,
      percentile_cont(0.5) within group (order by case when s.views > 0 and s.engagements is not null then s.engagements::numeric / s.views * 100 end) as median_rate
    from months left join snaps s on s.reporting_month = months.m
    group by months.m
  ),
  latest_report as (
    select distinct on (c.participant_id) c.* from public.m_business_checkins c join filtered f on f.id = c.participant_id
    where c.reporting_month < month_end order by c.participant_id, c.reporting_month desc
  ),
  online_baseline as (select baseline_online_sales / baseline_sales * 100 as share from filtered where baseline_online_sales is not null and baseline_sales > 0),
  online_latest as (select online_sales / sales * 100 as share from latest_report where online_sales is not null and sales > 0),
  channels as (
    select channel, count(*) as n from (
      select f.id, unnest(case when coalesce(array_length(lr.sales_channels, 1), 0) > 0 then lr.sales_channels else f.baseline_channels end) as channel
      from filtered f left join latest_report lr on lr.participant_id = f.id) x
    group by channel
  ),
  totals as (
    select
      (select count(*) from filtered) as participants,
      (select count(distinct participant_id) from accounts) as on_social,
      (select count(distinct participant_id) from this_month) as reported,
      (select count(*) from this_month) as snapshots,
      (select count(*) from this_month where status = 'verified') as verified,
      (select count(*) from this_month where status = 'queried') as queried,
      (select count(*) from growth) as growth_n,
      (select count(*) from growth where pct > 0) as growing,
      (select percentile_cont(0.5) within group (order by pct) from growth) as median_growth,
      (select count(distinct participant_id) from this_month) as month_participants,
      (select sum(engagements) from this_month) as month_engagements,
      (select sum(posts_published) from this_month) as month_posts,
      (select percentile_cont(0.5) within group (order by engagements::numeric / views * 100) from this_month where views > 0 and engagements is not null) as month_rate,
      (select count(*) from online_baseline) as online_baseline_n,
      (select percentile_cont(0.5) within group (order by share) from online_baseline) as online_baseline_median,
      (select count(*) from online_latest) as online_latest_n,
      (select percentile_cont(0.5) within group (order by share) from online_latest) as online_latest_median
  )
  select jsonb_build_object(
    'period', jsonb_build_object('month', month_start), 'min_group', min_group,
    'participants', t.participants, 'on_social', t.on_social, 'reported', t.reported,
    'snapshots', t.snapshots, 'verified', t.verified, 'queried', t.queried,
    'growth_n', t.growth_n,
    'growing', case when stakeholder and t.growth_n < min_group then null else t.growing end,
    'median_growth', case when t.growth_n = 0 or (stakeholder and t.growth_n < min_group) then null else round(t.median_growth::numeric, 1) end,
    'month_engagements', case when stakeholder and t.month_participants < min_group then null else t.month_engagements end,
    'month_posts', case when stakeholder and t.month_participants < min_group then null else t.month_posts end,
    'month_rate', case when t.month_rate is null or (stakeholder and t.month_participants < min_group) then null else round(t.month_rate::numeric, 1) end,
    'platforms', coalesce((select jsonb_agg(jsonb_build_object('label', case a.platform when 'tiktok' then 'TikTok' when 'instagram' then 'Instagram' else 'Facebook' end, 'count', a.n,
        'median_growth', case when g.n = 0 or (stakeholder and g.n < min_group) then null else round(g.median::numeric, 1) end) order by a.n desc)
      from (select platform, count(*) as n from accounts group by platform) a
      left join (select platform, count(*) as n, percentile_cont(0.5) within group (order by pct) as median from growth group by platform) g on g.platform = a.platform), '[]'::jsonb),
    'series', (select jsonb_agg(jsonb_build_object('month', s.m, 'reporters', s.participants,
        'engagements', case when s.snapshots = 0 or (stakeholder and s.participants < min_group) then null else s.engagements end,
        'posts', case when s.snapshots = 0 or (stakeholder and s.participants < min_group) then null else s.posts end,
        'median_rate', case when s.median_rate is null or (stakeholder and s.participants < min_group) then null else round(s.median_rate::numeric, 1) end)
      order by s.m) from series s),
    'online', jsonb_build_object(
      'baseline_n', t.online_baseline_n,
      'baseline_median', case when t.online_baseline_n = 0 or (stakeholder and t.online_baseline_n < min_group) then null else round(t.online_baseline_median::numeric) end,
      'latest_n', t.online_latest_n,
      'latest_median', case when t.online_latest_n = 0 or (stakeholder and t.online_latest_n < min_group) then null else round(t.online_latest_median::numeric) end),
    'channels', coalesce((select jsonb_agg(jsonb_build_object('label', channel, 'count', n)) from channels), '[]'::jsonb)
  ) into result
  from totals t;
  return result;
end;
$$;

-- 6. Dashboard updates: customer growth from the sign-up baseline; social media flags in Needs attention.
-- (Same as 009 apart from the marked changes.)
create or replace function public.m_dashboard_v2(
  target_programme uuid default null,
  target_cohort uuid default null,
  target_state text default null,
  target_month date default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  caller_role public.m_role := public.m_current_role();
  min_group constant integer := 3;
  month_start date := date_trunc('month', coalesce(target_month, (date_trunc('month', now()) - interval '1 month')::date))::date;
  month_end date := (date_trunc('month', coalesce(target_month, (date_trunc('month', now()) - interval '1 month')::date)) + interval '1 month')::date;
  stakeholder boolean;
  result jsonb;
begin
  if caller_role is null or caller_role not in ('admin'::public.m_role, 'mentor'::public.m_role, 'stakeholder'::public.m_role) then
    raise exception 'Only active programme staff can view dashboard statistics.';
  end if;
  stakeholder := caller_role = 'stakeholder'::public.m_role;

  with scoped as (
    select p.*
    from public.m_participants p
    where p.active
      and (caller_role = 'admin'::public.m_role
        or (caller_role = 'mentor'::public.m_role and p.mentor_user_id = caller)
        or (caller_role = 'stakeholder'::public.m_role and exists(
              select 1 from public.m_cohort_access access
              where access.user_id = caller and access.cohort_id = p.cohort_id)))
  ),
  filtered as (
    select s.*,
      s.onboarding_completed_at is not null
        and coalesce(s.baseline_month, date_trunc('month', s.onboarding_completed_at)::date) < month_start as expected
    from scoped s
    left join public.m_cohorts cohort on cohort.id = s.cohort_id
    where (target_programme is null or cohort.programme_id = target_programme)
      and (target_cohort is null or s.cohort_id = target_cohort)
      and (target_state is null or s.state = target_state)
  ),
  reports as (
    select c.participant_id, c.reporting_month, c.sales, c.customer_count, c.employee_count,
           coalesce(c.net_profit, c.sales - c.operating_costs) as profit, c.impact_story, c.story_consent
    from public.m_business_checkins c
    join filtered f on f.id = c.participant_id
    where c.reporting_month < month_end
  ),
  latest as (
    select distinct on (r.participant_id) r.* from reports r order by r.participant_id, r.reporting_month desc
  ),
  first_report as (
    select distinct on (r.participant_id) r.* from reports r order by r.participant_id, r.reporting_month
  ),
  sales_change as (
    select f.id, (l.sales - f.baseline_sales) / f.baseline_sales * 100 as pct
    from filtered f join latest l on l.participant_id = f.id
    where f.baseline_sales > 0 and l.sales is not null
  ),
  profit_pair as (
    select f.baseline_profit, l.profit
    from filtered f join latest l on l.participant_id = f.id
    where f.baseline_profit is not null and l.profit is not null
  ),
  jobs as (
    select f.employee_count as baseline_jobs, l.employee_count as latest_jobs
    from filtered f join latest l on l.participant_id = f.id
    where f.employee_count is not null and l.employee_count is not null
  ),
  customers as (
    -- Baseline customers from sign-up when given; otherwise the participant's first monthly update.
    select coalesce(f.baseline_customers, fr.customer_count) as first_customers, l.customer_count as latest_customers
    from filtered f
    join latest l on l.participant_id = f.id
    left join first_report fr on fr.participant_id = f.id and fr.reporting_month < l.reporting_month
    where l.customer_count is not null and coalesce(f.baseline_customers, fr.customer_count) is not null
  ),
  months as (
    select generate_series(month_start - interval '11 months', month_start::timestamp, interval '1 month')::date as m
  ),
  series as (
    select months.m,
      count(r.participant_id) as reporters,
      percentile_cont(0.5) within group (order by r.sales) as median_sales,
      percentile_cont(0.5) within group (order by r.profit) as median_profit
    from months left join reports r on r.reporting_month = months.m
    group by months.m
  ),
  assigned as (
    select ma.participant_id, ma.module_id, module.course_id,
           public.m_module_complete_for(ma.participant_id, ma.module_id) as complete
    from public.m_module_assignments ma
    join filtered f on f.id = ma.participant_id
    join public.m_modules module on module.id = ma.module_id and module.published
  ),
  course_progress as (
    select a.course_id, a.participant_id, bool_and(a.complete) as finished
    from assigned a group by a.course_id, a.participant_id
  ),
  attendance as (
    select record.participant_id, session.session_date, record.status
    from public.m_attendance_records record
    join filtered f on f.id = record.participant_id
    join public.m_attendance_sessions session on session.id = record.session_id
    where session.session_date < month_end
  ),
  cohort_rows as (
    select cohort.id, cohort.name, programme.name as programme_name,
      count(f.id) as participants,
      count(f.id) filter (where f.expected) as expected,
      count(f.id) filter (where f.expected and exists(
        select 1 from reports r where r.participant_id = f.id and r.reporting_month = month_start)) as reported,
      (select round(100.0 * count(*) filter (where a.complete) / nullif(count(*), 0))
         from assigned a join filtered f2 on f2.id = a.participant_id where f2.cohort_id = cohort.id) as completion_pct,
      (select round(100.0 * count(*) filter (where at.status = 'present') / nullif(count(*) filter (where at.status <> 'unmarked'), 0))
         from attendance at join filtered f3 on f3.id = at.participant_id where f3.cohort_id = cohort.id) as attendance_pct,
      (select count(*) from sales_change sc join filtered f4 on f4.id = sc.id where f4.cohort_id = cohort.id) as growth_n,
      (select percentile_cont(0.5) within group (order by sc.pct)
         from sales_change sc join filtered f5 on f5.id = sc.id where f5.cohort_id = cohort.id) as median_growth
    from filtered f
    join public.m_cohorts cohort on cohort.id = f.cohort_id
    left join public.m_programmes programme on programme.id = cohort.programme_id
    group by cohort.id, cohort.name, programme.name
  ),
  counts as (
    select
      (select count(*) from filtered) as participants,
      (select count(*) from filtered where expected) as expected,
      (select count(*) from filtered f where f.expected and exists(
         select 1 from reports r where r.participant_id = f.id and r.reporting_month = month_start)) as reported,
      (select count(*) from sales_change) as sales_n,
      (select count(*) from sales_change where pct > 0) as sales_growing,
      (select percentile_cont(0.5) within group (order by pct) from sales_change) as sales_median_change,
      (select count(*) from profit_pair) as profit_n,
      (select count(*) from profit_pair where profit > baseline_profit) as profit_growing,
      (select avg(baseline_profit) from profit_pair) as paired_baseline,
      (select avg(profit) from profit_pair) as paired_latest,
      (select count(*) from latest where profit is not null) as profit_reporting,
      (select avg(profit) from latest) as latest_profit_avg,
      (select count(*) from jobs) as jobs_n,
      (select sum(baseline_jobs) from jobs) as jobs_baseline,
      (select sum(latest_jobs) from jobs) as jobs_latest,
      (select count(*) from customers) as customers_n,
      (select sum(first_customers) from customers) as customers_first,
      (select sum(latest_customers) from customers) as customers_latest
  ),
  bucketed as (
    select label, count(*) as n from (
      select case
        when nullif(btrim(coalesce(f.state, '')), '') is null then 'Not provided' else btrim(f.state) end as label
      from filtered f) x group by label
  )
  select jsonb_build_object(
    'period', jsonb_build_object('month', month_start, 'due', (month_end + 9), 'due_passed', current_date > month_end + 9),
    'role', caller_role, 'min_group', min_group,
    'states', coalesce((select jsonb_agg(state order by state) from (
                select distinct state from scoped where nullif(btrim(state), '') is not null) st), '[]'::jsonb),
    'impact', (select jsonb_build_object(
      'participants', c.participants,
      'expected', c.expected,
      'reported', c.reported,
      'sales_n', c.sales_n,
      'sales_growing', case when stakeholder and c.sales_n < min_group then null else c.sales_growing end,
      'sales_median_change', case when c.sales_n = 0 or (stakeholder and c.sales_n < min_group) then null else round(c.sales_median_change::numeric, 1) end,
      'profit_n', c.profit_n,
      'profit_growing', case when stakeholder and c.profit_n < min_group then null else c.profit_growing end,
      'profit_change_pct', case when c.profit_n = 0 or c.paired_baseline = 0 or (stakeholder and c.profit_n < min_group) then null
                                else round((c.paired_latest - c.paired_baseline) / abs(c.paired_baseline) * 100) end,
      'paired_baseline', case when c.profit_n = 0 or (stakeholder and c.profit_n < min_group) then null else round(c.paired_baseline) end,
      'paired_latest', case when c.profit_n = 0 or (stakeholder and c.profit_n < min_group) then null else round(c.paired_latest) end,
      'profit_reporting', c.profit_reporting,
      'latest_profit_avg', case when c.profit_reporting = 0 or (stakeholder and c.profit_reporting < min_group) then null else round(c.latest_profit_avg) end,
      'jobs_n', c.jobs_n,
      'jobs_baseline', case when stakeholder and c.jobs_n < min_group then null else c.jobs_baseline end,
      'jobs_latest', case when stakeholder and c.jobs_n < min_group then null else c.jobs_latest end,
      'customers_n', c.customers_n,
      'customers_first', case when stakeholder and c.customers_n < min_group then null else c.customers_first end,
      'customers_latest', case when stakeholder and c.customers_n < min_group then null else c.customers_latest end,
      'bands', case when c.sales_n = 0 or (stakeholder and c.sales_n < min_group) then null else (
        select jsonb_build_object(
          'declined', count(*) filter (where pct < -10),
          'flat', count(*) filter (where pct >= -10 and pct <= 10),
          'grew', count(*) filter (where pct > 10 and pct <= 50),
          'grew_big', count(*) filter (where pct > 50))
        from sales_change) end,
      'baseline_median_sales', (select case when count(*) = 0 or (stakeholder and count(*) < min_group) then null
                                  else round(percentile_cont(0.5) within group (order by baseline_sales)::numeric) end
                                from filtered where baseline_sales is not null),
      'baseline_median_profit', (select case when count(*) = 0 or (stakeholder and count(*) < min_group) then null
                                   else round(percentile_cont(0.5) within group (order by baseline_profit)::numeric) end
                                 from filtered where baseline_profit is not null),
      'series', (select jsonb_agg(jsonb_build_object(
          'month', s.m, 'reporters', s.reporters,
          'median_sales', case when s.reporters = 0 or (stakeholder and s.reporters < min_group) then null else round(s.median_sales::numeric) end,
          'median_profit', case when s.reporters = 0 or (stakeholder and s.reporters < min_group) then null else round(s.median_profit::numeric) end)
        order by s.m) from series s),
      'stories', coalesce((select jsonb_agg(story order by story->>'month' desc) from (
          select jsonb_build_object('text', r.impact_story, 'month', r.reporting_month,
                   'sector', f.sector, 'state', f.state,
                   'business', case when stakeholder then null else f.business_name end) as story
          from reports r join filtered f on f.id = r.participant_id
          where r.story_consent and nullif(btrim(coalesce(r.impact_story, '')), '') is not null
          order by r.reporting_month desc limit 6) stories), '[]'::jsonb)
    ) from counts c),
    'learning', jsonb_build_object(
      'modules_assigned', (select count(*) from assigned),
      'modules_completed', (select count(*) from assigned where complete),
      'active_learners', (select count(distinct x.participant_id) from (
          select progress.participant_id from public.m_resource_progress progress join filtered f on f.id = progress.participant_id
          where progress.studied_at >= month_start and progress.studied_at < month_end
          union all
          select submission.participant_id from public.m_assessment_submissions submission join filtered f on f.id = submission.participant_id
          where submission.submitted_at >= month_start and submission.submitted_at < month_end) x),
      'assessments_passed', (select count(distinct (submission.participant_id, submission.assessment_id))
          from public.m_assessment_submissions submission join filtered f on f.id = submission.participant_id
          where submission.passed and submission.submitted_at < month_end),
      'pending_grading', case when stakeholder then null else (select count(*)
          from public.m_assessment_submissions submission join filtered f on f.id = submission.participant_id
          where submission.status = 'submitted') end,
      'attendance_marked', (select count(*) from attendance where status <> 'unmarked'),
      'attendance_present', (select count(*) from attendance where status = 'present'),
      'month_attendance_marked', (select count(*) from attendance where status <> 'unmarked' and session_date >= month_start),
      'month_attendance_present', (select count(*) from attendance where status = 'present' and session_date >= month_start),
      'courses', coalesce((select jsonb_agg(jsonb_build_object('title', course.title, 'participants', cp.n, 'finished', cp.finished) order by course.title)
          from (select course_id, count(*) as n, count(*) filter (where finished) as finished from course_progress group by course_id) cp
          join public.m_courses course on course.id = cp.course_id), '[]'::jsonb)
    ),
    'reach', jsonb_build_object(
      'by_state', coalesce((select jsonb_agg(jsonb_build_object('label', label, 'count', n)) from bucketed), '[]'::jsonb),
      'by_gender', coalesce((select jsonb_agg(jsonb_build_object('label', label, 'count', n)) from (
          select coalesce(nullif(btrim(gender), ''), 'Not provided') as label, count(*) as n from filtered group by 1) g), '[]'::jsonb),
      'by_sector', coalesce((select jsonb_agg(jsonb_build_object('label', label, 'count', n)) from (
          select coalesce(nullif(btrim(sector), ''), 'Not provided') as label, count(*) as n from filtered group by 1) g), '[]'::jsonb),
      'by_registration', coalesce((select jsonb_agg(jsonb_build_object('label', label, 'count', n)) from (
          select coalesce(nullif(btrim(registration_status), ''), 'Not provided') as label, count(*) as n from filtered group by 1) g), '[]'::jsonb),
      'by_age', coalesce((select jsonb_agg(jsonb_build_object('label', label, 'count', n) order by sort_key) from (
          select case when age is null then 'Not provided' when age < 25 then 'Under 25' when age < 35 then '25–34'
                      when age < 45 then '35–44' when age < 55 then '45–54' else '55 and over' end as label,
                 case when age is null then 9 when age < 25 then 1 when age < 35 then 2 when age < 45 then 3 when age < 55 then 4 else 5 end as sort_key,
                 count(*) as n
          from filtered group by 1, 2) g), '[]'::jsonb)
    ),
    'cohorts', coalesce((select jsonb_agg(jsonb_build_object(
        'id', cr.id, 'name', cr.name, 'programme', cr.programme_name, 'participants', cr.participants,
        'expected', cr.expected, 'reported', cr.reported, 'completion_pct', cr.completion_pct, 'attendance_pct', cr.attendance_pct,
        'growth_n', cr.growth_n,
        'median_growth', case when cr.growth_n = 0 or (stakeholder and cr.growth_n < min_group) then null else round(cr.median_growth::numeric, 1) end)
      order by cr.name) from cohort_rows cr), '[]'::jsonb)
  ) into result;

  return result;
end;
$$;

drop function if exists public.m_dashboard_attention(uuid, uuid, date);
create or replace function public.m_dashboard_attention(
  target_programme uuid default null,
  target_cohort uuid default null,
  target_month date default null
)
returns table(
  participant_id uuid, full_name text, business_name text, cohort_name text, mentor_name text, phone text,
  missing_report boolean, profit_falling boolean, learning_inactive boolean, low_attendance boolean, profile_incomplete boolean,
  social_missing boolean, social_queried boolean,
  last_report_month date, last_activity timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  caller_role public.m_role := public.m_current_role();
  month_start date := date_trunc('month', coalesce(target_month, (date_trunc('month', now()) - interval '1 month')::date))::date;
begin
  if caller_role is null or caller_role not in ('admin'::public.m_role, 'mentor'::public.m_role) then
    raise exception 'Only administrators and mentors can view participants who need attention.';
  end if;

  return query
  with people as (
    select p.*, cohort.name as cohort_label, mentor.display_name as mentor_label,
      p.onboarding_completed_at is not null
        and coalesce(p.baseline_month, date_trunc('month', p.onboarding_completed_at)::date) < month_start as expected
    from public.m_participants p
    left join public.m_cohorts cohort on cohort.id = p.cohort_id
    left join public.m_memberships mentor on mentor.user_id = p.mentor_user_id
    where p.active
      and (caller_role = 'admin'::public.m_role or p.mentor_user_id = caller)
      and (target_programme is null or cohort.programme_id = target_programme)
      and (target_cohort is null or p.cohort_id = target_cohort)
  ),
  flags as (
    select pe.*,
      pe.expected and not exists(
        select 1 from public.m_business_checkins c where c.participant_id = pe.id and c.reporting_month = month_start) as missing,
      (select (array_agg(coalesce(c.net_profit, c.sales - c.operating_costs) order by c.reporting_month desc))[1:3]
         from public.m_business_checkins c where c.participant_id = pe.id and c.reporting_month <= month_start) as recent_profits,
      (select max(c.reporting_month) from public.m_business_checkins c where c.participant_id = pe.id) as last_month,
      greatest(
        (select max(progress.studied_at) from public.m_resource_progress progress where progress.participant_id = pe.id),
        (select max(submission.submitted_at) from public.m_assessment_submissions submission where submission.participant_id = pe.id)) as last_seen,
      exists(select 1 from public.m_module_assignments ma join public.m_modules module on module.id = ma.module_id and module.published
             where ma.participant_id = pe.id and not public.m_module_complete_for(pe.id, ma.module_id)) as unfinished,
      (select count(*) filter (where r.status <> 'unmarked') from public.m_attendance_records r where r.participant_id = pe.id) as marked,
      (select count(*) filter (where r.status = 'present') from public.m_attendance_records r where r.participant_id = pe.id) as present,
      pe.expected and exists(
        select 1 from public.m_social_accounts sa where sa.participant_id = pe.id and sa.active
          and not exists(select 1 from public.m_social_snapshots ss where ss.account_id = sa.id and ss.reporting_month = month_start)) as social_gap,
      exists(select 1 from public.m_social_snapshots ss join public.m_social_accounts sa on sa.id = ss.account_id
             where sa.participant_id = pe.id and sa.active and ss.status = 'queried') as social_query
    from people pe
  ),
  evaluated as (
    select f.*,
      coalesce(array_length(f.recent_profits, 1) = 3 and f.recent_profits[1] < f.recent_profits[2] and f.recent_profits[2] < f.recent_profits[3], false) as falling,
      f.onboarding_completed_at is not null and f.unfinished
        and coalesce(f.last_seen, f.onboarding_completed_at) < now() - interval '14 days' as inactive,
      f.marked >= 2 and f.present::numeric / f.marked < 0.5 as low_att,
      f.onboarding_completed_at is null as no_profile
    from flags f
  )
  select e.id, e.full_name, e.business_name, e.cohort_label, e.mentor_label, e.phone,
         e.missing, e.falling, e.inactive, e.low_att, e.no_profile, e.social_gap, e.social_query, e.last_month, e.last_seen
  from evaluated e
  where e.missing or e.falling or e.inactive or e.low_att or e.no_profile or e.social_gap or e.social_query
  order by (e.missing::int + e.falling::int + e.inactive::int + e.low_att::int + e.no_profile::int + e.social_gap::int + e.social_query::int) desc, e.full_name;
end;
$$;

-- 7. Permissions. Internal helpers stay private; anonymous users get nothing.
revoke all on function public.m_stamp_checkin_author() from public;
revoke execute on function public.m_stamp_checkin_author() from anon, authenticated;
revoke all on function public.m_can_act_for_participant(uuid) from public;
revoke execute on function public.m_can_act_for_participant(uuid) from anon, authenticated;
revoke all on function public.m_can_use_evidence_folder(text) from public;
revoke execute on function public.m_can_use_evidence_folder(text) from anon;
grant execute on function public.m_can_use_evidence_folder(text) to authenticated;
revoke all on function public.m_save_business_profile_v2(uuid, jsonb) from public;
revoke execute on function public.m_save_business_profile_v2(uuid, jsonb) from anon;
grant execute on function public.m_save_business_profile_v2(uuid, jsonb) to authenticated;
revoke all on function public.m_save_social_snapshot(uuid, jsonb) from public;
revoke execute on function public.m_save_social_snapshot(uuid, jsonb) from anon;
grant execute on function public.m_save_social_snapshot(uuid, jsonb) to authenticated;
revoke all on function public.m_review_social_snapshot(uuid, text, text) from public;
revoke execute on function public.m_review_social_snapshot(uuid, text, text) from anon;
grant execute on function public.m_review_social_snapshot(uuid, text, text) to authenticated;
revoke all on function public.m_expired_social_screenshots() from public;
revoke execute on function public.m_expired_social_screenshots() from anon;
grant execute on function public.m_expired_social_screenshots() to authenticated;
revoke all on function public.m_mark_screenshots_deleted(uuid[]) from public;
revoke execute on function public.m_mark_screenshots_deleted(uuid[]) from anon;
grant execute on function public.m_mark_screenshots_deleted(uuid[]) to authenticated;
revoke all on function public.m_dashboard_social(uuid, uuid, text, date) from public;
revoke execute on function public.m_dashboard_social(uuid, uuid, text, date) from anon;
grant execute on function public.m_dashboard_social(uuid, uuid, text, date) to authenticated;
revoke all on function public.m_dashboard_v2(uuid, uuid, text, date) from public;
revoke execute on function public.m_dashboard_v2(uuid, uuid, text, date) from anon;
grant execute on function public.m_dashboard_v2(uuid, uuid, text, date) to authenticated;
revoke all on function public.m_dashboard_attention(uuid, uuid, date) from public;
revoke execute on function public.m_dashboard_attention(uuid, uuid, date) from anon;
grant execute on function public.m_dashboard_attention(uuid, uuid, date) to authenticated;
