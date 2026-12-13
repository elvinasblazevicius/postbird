-- Every vacancy a paid alert listed, per subscriber (src/lib/digest.ts): no later email lists it
-- again, whichever search or CV match brings it back. Kept 120 days (src/lib/feeds/sync.ts).
-- (alert_closing_sent, the old "Closing soon" record, is no longer written.)
create table if not exists alert_jobs_sent (
  subscriber_id bigint not null references subscribers(id) on delete cascade,
  job_id bigint not null references jobs(id) on delete cascade,
  sent_at timestamptz not null default now(),
  primary key (subscriber_id, job_id)
);
alter table alert_jobs_sent enable row level security;
-- What the closing-soon sections already listed counts as sent.
insert into alert_jobs_sent (subscriber_id, job_id, sent_at)
select subscriber_id, job_id, sent_at from alert_closing_sent on conflict do nothing;
