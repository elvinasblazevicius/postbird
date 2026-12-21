-- Automated visits recorded before the site waited for a person (src/components/tracking.tsx: views count
-- only once someone moves the mouse, touches the screen or types). On 6–8 and 20 December 2026 (Vietnam
-- days) crawlers running the pages' code under an ordinary browser name were counted as about 2,400
-- visitors: nearly all in the United States, all new, no referring site, no ad, and only page and job
-- views (no search, click or sign-up).
--
-- Those visitors' events on those days are moved here, not deleted: the admin page counts only `events`,
-- and a row can be moved back with
--   insert into events select id, created_at, type, path, job_id, visitor, referrer, props, net from events_excluded where …
-- A one-off table: drop it once those figures are no longer wanted.
create table if not exists events_excluded (
  id bigint primary key,
  created_at timestamptz not null,
  type text not null,
  path text,
  job_id bigint,
  visitor text,
  referrer text,
  props jsonb,
  net text,
  reason text not null
);
alter table events_excluded enable row level security;

with spans(f, t) as (
  values ('2026-12-05 17:00+00'::timestamptz, '2026-12-08 17:00+00'::timestamptz),  -- 6–8 Dec, Vietnam time
         ('2026-12-19 17:00+00'::timestamptz, '2026-12-20 17:00+00'::timestamptz)   -- 20 Dec, Vietnam time
),
day_visitor as (
  select (e.created_at at time zone 'Asia/Ho_Chi_Minh')::date as d, e.visitor
  from events e join spans s on e.created_at >= s.f and e.created_at < s.t
  where e.visitor is not null
  group by 1, 2
  having bool_and(e.type in ('pageview', 'job_view'))
     and bool_and(e.referrer is null)
     and bool_and(e.props->'campaign' is null and coalesce(e.path, '') !~* '[?&](utm_|fbclid|msclkid|gclid)')
     and max(e.props->>'country') filter (where e.type = 'pageview') = 'US'
     and not coalesce(bool_or(e.props->>'returning' = 'true'), false)
),
moved as (
  delete from events e
  using day_visitor v, spans s
  where e.visitor = v.visitor and e.created_at >= s.f and e.created_at < s.t
    and (e.created_at at time zone 'Asia/Ho_Chi_Minh')::date = v.d
  returning e.id, e.created_at, e.type, e.path, e.job_id, e.visitor, e.referrer, e.props, e.net
)
insert into events_excluded (id, created_at, type, path, job_id, visitor, referrer, props, net, reason)
select id, created_at, type, path, job_id, visitor, referrer, props, net, 'automated visits (6–8 and 20 Dec 2026)' from moved
on conflict (id) do nothing;
