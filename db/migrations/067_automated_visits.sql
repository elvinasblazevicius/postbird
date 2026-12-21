-- Automated visits recorded before the site waited for a person (src/components/tracking.tsx: views count
-- only once someone moves the mouse, touches the screen, clicks or types). On 6–8 and 20 December 2026
-- (Vietnam days) crawlers running the pages' code under an ordinary browser name were counted as more
-- than 2,000 visitors: nearly all in the United States, all new, no referring site, no ad, no email link,
-- and only page and job views (no search, click or sign-up).
--
-- Those visitors' events in those days are moved here, not deleted: the admin page counts only `events`.
-- A visitor is judged on all their events (the visitor code changes at midnight UTC, 07:00 in Vietnam, so a
-- day either side is looked at too). The connection code (`net`) isn't copied: the privacy policy deletes it
-- after 2 days. Rows are deleted with the visit counts' retention (src/lib/feeds/sync.ts). To put rows back:
--   insert into events (id, created_at, type, path, job_id, visitor, referrer, props)
--   select id, created_at, type, path, job_id, visitor, referrer, props from events_excluded where …
create table if not exists events_excluded (
  id bigint primary key,
  created_at timestamptz not null,
  type text not null,
  path text,
  job_id bigint,
  visitor text,
  referrer text,
  props jsonb,
  reason text not null
);
alter table events_excluded enable row level security;

with spans(f, t) as (
  values ('2026-12-05 17:00+00'::timestamptz, '2026-12-08 17:00+00'::timestamptz),  -- 6–8 Dec, Vietnam time
         ('2026-12-19 17:00+00'::timestamptz, '2026-12-20 17:00+00'::timestamptz)   -- 20 Dec, Vietnam time
),
candidates as (
  select distinct e.visitor from events e join spans s on e.created_at >= s.f and e.created_at < s.t
  where e.visitor is not null
),
automated as (
  select e.visitor
  from events e join candidates c on c.visitor = e.visitor
  where e.created_at >= '2026-12-04 17:00+00' and e.created_at < '2026-12-21 17:00+00'
  group by e.visitor
  having bool_and(e.type in ('pageview', 'job_view'))
     and bool_and(e.referrer is null)
     and bool_and(e.props->'campaign' is null and coalesce(e.path, '') !~* '[?&](utm_|fbclid|msclkid|gclid)')
     and not coalesce(bool_or(e.props ? 'via'), false)          -- a job opened from one of our emails
     and max(e.props->>'country') filter (where e.type = 'pageview') = 'US'
     and not coalesce(bool_or(e.props->>'returning' = 'true'), false)
),
moved as (
  delete from events e
  using automated a, spans s
  where e.visitor = a.visitor and e.created_at >= s.f and e.created_at < s.t
  returning e.id, e.created_at, e.type, e.path, e.job_id, e.visitor, e.referrer, e.props
)
insert into events_excluded (id, created_at, type, path, job_id, visitor, referrer, props, reason)
select id, created_at, type, path, job_id, visitor, referrer, props, 'automated visits (6–8 and 20 Dec 2026)' from moved
on conflict (id) do update set reason = excluded.reason;
