-- Premium: vacancies ranked against the subscriber's CV (src/lib/matching).
-- Only the CV's text is kept (the uploaded file is read and discarded); it is processed by
-- Postbird's own scheduled job with a model that runs there, never sent to another service.
create table if not exists subscriber_cvs (
  subscriber_id bigint primary key references subscribers(id) on delete cascade,
  cv_text text not null,
  file_name text,
  -- Read from the text when it is saved (src/lib/matching/facts.ts): highest degree, years of
  -- experience, languages. Shown on the account page and used for the reasons of each match.
  facts jsonb not null default '{}'::jsonb,
  -- Set by the matching job: the CV's vectors (mean, then each part, 384 numbers each, flattened).
  embedding real[],
  chunk_count int,
  embedded_at timestamptz,
  matched_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists job_embeddings (
  job_id bigint primary key references jobs(id) on delete cascade,
  embedding real[] not null,
  embedded_at timestamptz not null default now()
);

create table if not exists cv_matches (
  subscriber_id bigint not null references subscribers(id) on delete cascade,
  job_id bigint not null references jobs(id) on delete cascade,
  score smallint not null check (score between 0 and 100),
  -- [{ "ok": true, "text": "Your Master's meets the degree asked for" }, …]
  reasons jsonb not null default '[]'::jsonb,
  computed_at timestamptz not null default now(),
  primary key (subscriber_id, job_id)
);
create index if not exists cv_matches_score_idx on cv_matches (subscriber_id, score desc);

-- Like every table: no access through Supabase's public API, only through the server's own connection.
alter table subscriber_cvs enable row level security;
alter table job_embeddings enable row level security;
alter table cv_matches enable row level security;

-- The matching job's lock (acquireLock in src/lib/feeds/sync.ts).
insert into locks (name) values ('matching') on conflict do nothing;
