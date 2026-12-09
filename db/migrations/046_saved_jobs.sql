-- Saved vacancies, kept with the account so they show on every device where the person is signed
-- in (src/lib/saved-jobs.ts, /api/saved-jobs). A snapshot of the title, employer and page keeps a
-- closed vacancy readable in the application tracker.
create table if not exists saved_jobs (
  subscriber_id bigint not null references subscribers(id) on delete cascade,
  job_id bigint not null,
  path text not null,
  title text not null,
  org text,
  saved_at timestamptz not null default now(),
  -- Where the person is with it: null (not applied yet), applied, interview, offer, closed.
  stage text check (stage in ('saved', 'applied', 'interview', 'offer', 'closed')),
  stage_at timestamptz,
  primary key (subscriber_id, job_id)
);
alter table saved_jobs enable row level security;
