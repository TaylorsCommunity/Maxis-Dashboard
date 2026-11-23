-- 011: monthly-update reminders (phase 3), the English / Bahasa Malaysia setting (phase 4),
-- and alerts that reach only the participant's assigned mentor.
-- Idempotent and safe to re-run. Adds no programme records. Run after 010.

-- 1. Language preference. It only changes what the person sees; stored data stays the same.
alter table public.m_memberships add column if not exists language text not null default 'en';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'm_memberships_language_check') then
    alter table public.m_memberships add constraint m_memberships_language_check check (language in ('en', 'ms'));
  end if;
end $$;

-- People cannot update their own membership row (it holds their role), so the language goes through this function.
create or replace function public.m_set_language(target_language text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  if target_language is null or target_language not in ('en', 'ms') then
    raise exception 'Choose English or Bahasa Malaysia.';
  end if;
  update public.m_memberships set language = target_language
  where user_id = (select auth.uid()) and active;
  if not found then raise exception 'Your account is not active in this portal.'; end if;
  return target_language;
end;
$$;

-- 2. Social media updates alert the participant's assigned mentor only (never other mentors in the cohort,
--    and never administrators). One unread alert per participant, refreshed for the latest month.
--    The alert closes by itself once nothing from that participant is left to check.
create or replace function public.m_notify_social_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner public.m_participants%rowtype;
  alert_body text;
begin
  select p.* into owner
  from public.m_social_accounts account
  join public.m_participants p on p.id = account.participant_id
  where account.id = new.account_id;
  if owner.id is null then return new; end if;

  if new.status = 'submitted' then
    -- No alert when the mentor entered the figures themselves.
    if owner.mentor_user_id is null or owner.mentor_user_id = new.entered_by then return new; end if;
    alert_body := owner.full_name || ' sent social media figures for ' || to_char(new.reporting_month, 'FMMonth YYYY');
    update public.m_notifications
    set body = alert_body, created_at = now()
    where user_id = owner.mentor_user_id and kind = 'social_submitted' and entity_id = owner.id and read_at is null;
    if not found then
      insert into public.m_notifications(user_id, kind, title, body, entity_type, entity_id)
      values (owner.mentor_user_id, 'social_submitted', 'Social media figures to check', alert_body, 'participant', owner.id);
    end if;
  elsif tg_op = 'UPDATE' and old.status = 'submitted' then
    if not exists(
      select 1 from public.m_social_snapshots snapshot
      join public.m_social_accounts account on account.id = snapshot.account_id
      where account.participant_id = owner.id and snapshot.status = 'submitted'
    ) then
      update public.m_notifications set read_at = now()
      where kind = 'social_submitted' and entity_id = owner.id and read_at is null;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists m_social_snapshot_notification on public.m_social_snapshots;
create trigger m_social_snapshot_notification
after insert or update of status, followers, views, engagements, screenshot_path on public.m_social_snapshots
for each row execute function public.m_notify_social_update();

-- 3. When a participant moves to another mentor, the previous mentor's unread alerts for them close
--    (that mentor can no longer open the work), and the new mentor is alerted to anything still waiting.
create or replace function public.m_move_mentor_notifications()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.mentor_user_id is not distinct from old.mentor_user_id then return new; end if;

  if old.mentor_user_id is not null then
    update public.m_notifications alert set read_at = now()
    where alert.read_at is null and alert.user_id = old.mentor_user_id
      and ((alert.kind = 'assignment_submitted' and alert.entity_id in (
              select submission.id from public.m_assessment_submissions submission where submission.participant_id = new.id))
        or (alert.kind = 'social_submitted' and alert.entity_id = new.id));
  end if;
  if new.mentor_user_id is null then return new; end if;

  insert into public.m_notifications(user_id, kind, title, body, entity_type, entity_id)
  select new.mentor_user_id, 'assignment_submitted', 'Assignment ready for grading',
         new.full_name || ' submitted ' || assessment.title, 'assessment_submission', submission.id
  from public.m_assessment_submissions submission
  join public.m_assessments assessment on assessment.id = submission.assessment_id
  where submission.participant_id = new.id and submission.status = 'submitted'
    and not exists(select 1 from public.m_notifications alert
                   where alert.user_id = new.mentor_user_id and alert.entity_id = submission.id and alert.read_at is null);

  if exists(select 1 from public.m_social_snapshots snapshot
            join public.m_social_accounts account on account.id = snapshot.account_id
            where account.participant_id = new.id and snapshot.status = 'submitted')
     and not exists(select 1 from public.m_notifications alert
                    where alert.user_id = new.mentor_user_id and alert.kind = 'social_submitted'
                      and alert.entity_id = new.id and alert.read_at is null) then
    insert into public.m_notifications(user_id, kind, title, body, entity_type, entity_id)
    values (new.mentor_user_id, 'social_submitted', 'Social media figures to check',
            new.full_name || ' has social media figures waiting to be checked', 'participant', new.id);
  end if;
  return new;
end;
$$;

drop trigger if exists m_participant_mentor_change on public.m_participants;
create trigger m_participant_mentor_change
after update of mentor_user_id on public.m_participants
for each row execute function public.m_move_mentor_notifications();

-- 4. WhatsApp reminder log. The portal opens WhatsApp with a ready message; this records who reminded whom,
--    so a participant's mentor and the admins can see that a reminder already went out.
--    No table policies: it is read and written only through the two functions below.
create table if not exists public.m_reminders (
  id uuid primary key default gen_random_uuid(),
  participant_id uuid not null references public.m_participants(id) on delete cascade,
  reporting_month date not null,
  channel text not null default 'whatsapp' check (channel in ('whatsapp')),
  sent_by uuid references public.m_memberships(user_id) on delete set null,
  sent_at timestamptz not null default now()
);
create index if not exists m_reminders_participant_idx on public.m_reminders(participant_id, reporting_month, sent_at desc);
alter table public.m_reminders enable row level security;
revoke all on table public.m_reminders from anon, authenticated;

create or replace function public.m_log_reminder(target_participant uuid, target_month date)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  sent timestamptz;
begin
  if target_participant is null or target_month is null then raise exception 'Choose a participant and month.'; end if;
  if not (public.m_current_role() in ('admin'::public.m_role, 'mentor'::public.m_role)
          and public.m_can_access_participant(target_participant)) then
    raise exception 'You cannot send reminders to this participant.';
  end if;
  insert into public.m_reminders(participant_id, reporting_month, channel, sent_by)
  values (target_participant, date_trunc('month', target_month)::date, 'whatsapp', (select auth.uid()))
  returning sent_at into sent;
  return sent;
end;
$$;

-- Language and latest reminder for each participant the caller looks after (admins: everyone).
create or replace function public.m_reminder_status(target_month date)
returns table(participant_id uuid, language text, reminded_at timestamptz, reminded_by text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  caller uuid := (select auth.uid());
  caller_role public.m_role := public.m_current_role();
  month_start date := date_trunc('month', coalesce(target_month, now()::date))::date;
begin
  if caller_role is null or caller_role not in ('admin'::public.m_role, 'mentor'::public.m_role) then
    raise exception 'Only administrators and mentors can send reminders.';
  end if;
  return query
  select p.id, coalesce(membership.language, 'en'), latest.sent_at, sender.display_name
  from public.m_participants p
  left join public.m_memberships membership on membership.user_id = p.user_id
  left join lateral (
    select r.sent_at, r.sent_by from public.m_reminders r
    where r.participant_id = p.id and r.reporting_month = month_start
    order by r.sent_at desc limit 1
  ) latest on true
  left join public.m_memberships sender on sender.user_id = latest.sent_by
  where p.active and (caller_role = 'admin'::public.m_role or p.mentor_user_id = caller);
end;
$$;

-- 5. What the signed-in person should be reminded about: unread alerts by kind and, for participants,
--    whether the update for target_month (the month before today, in the browser's time zone) is still missing.
--    Updates are due on the 10th of the following month.
create or replace function public.m_my_reminders(target_month date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  month_start date := date_trunc('month', coalesce(target_month, now()::date))::date;
  me public.m_participants%rowtype;
  result jsonb;
begin
  if caller is null or not public.m_is_active_member() then return null; end if;
  result := jsonb_build_object('unread', coalesce((
    select jsonb_object_agg(kind, total) from (
      select alert.kind, count(*) as total from public.m_notifications alert
      where alert.user_id = caller and alert.read_at is null group by alert.kind) unread), '{}'::jsonb));
  select * into me from public.m_participants where user_id = caller and active limit 1;
  if me.id is not null then
    result := result || jsonb_build_object(
      'month', month_start,
      'expected', me.onboarding_completed_at is not null
        and coalesce(me.baseline_month, date_trunc('month', me.onboarding_completed_at)::date) < month_start,
      'has_update', exists(select 1 from public.m_business_checkins c where c.participant_id = me.id and c.reporting_month = month_start),
      'social_missing', (select count(*) from public.m_social_accounts account
                         where account.participant_id = me.id and account.active
                           and not exists(select 1 from public.m_social_snapshots snapshot
                                          where snapshot.account_id = account.id and snapshot.reporting_month = month_start)),
      'queried', (select count(*) from public.m_social_snapshots snapshot
                  join public.m_social_accounts account on account.id = snapshot.account_id
                  where account.participant_id = me.id and account.active and snapshot.status = 'queried'));
  end if;
  return result;
end;
$$;

-- 6. Permissions. Trigger functions stay private; anonymous users get nothing.
revoke all on function public.m_notify_social_update() from public;
revoke execute on function public.m_notify_social_update() from anon, authenticated;
revoke all on function public.m_move_mentor_notifications() from public;
revoke execute on function public.m_move_mentor_notifications() from anon, authenticated;

revoke all on function public.m_set_language(text) from public;
revoke execute on function public.m_set_language(text) from anon;
grant execute on function public.m_set_language(text) to authenticated;
revoke all on function public.m_log_reminder(uuid, date) from public;
revoke execute on function public.m_log_reminder(uuid, date) from anon;
grant execute on function public.m_log_reminder(uuid, date) to authenticated;
revoke all on function public.m_reminder_status(date) from public;
revoke execute on function public.m_reminder_status(date) from anon;
grant execute on function public.m_reminder_status(date) to authenticated;
revoke all on function public.m_my_reminders(date) from public;
revoke execute on function public.m_my_reminders(date) from anon;
grant execute on function public.m_my_reminders(date) to authenticated;

-- Intentionally no INSERT statements for programme data.
