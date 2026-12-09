-- AI matching (src/lib/matching/ai.ts): with the subscriber's consent, the CV's text, with contact
-- details removed (redact.ts), is compared with vacancies by Anthropic's Claude models.
-- ai_consent_at: when the subscriber agreed (null: matching stays on our own model only).
alter table subscriber_cvs add column if not exists ai_consent_at timestamptz;

-- One row per CV and vacancy the AI has looked at: a quick screen (Haiku, 0 to 100) for many, then a
-- full review (Sonnet: score and reasons, requirement by requirement) for the best. Deleted with the
-- CV, when it changes, and when consent is withdrawn.
create table if not exists cv_job_reviews (
  subscriber_id bigint not null references subscribers(id) on delete cascade,
  job_id bigint not null references jobs(id) on delete cascade,
  screen smallint check (screen between 0 and 100),
  screened_at timestamptz,
  score smallint check (score between 0 and 100),
  -- [{ "ok": false, "level": "partial", "text": "Asks for 5 years in procurement; you have about 3, at WFP" }, …]
  reasons jsonb,
  reviewed_at timestamptz,
  primary key (subscriber_id, job_id)
);
create index if not exists cv_job_reviews_review_idx on cv_job_reviews (subscriber_id, reviewed_at);
alter table cv_job_reviews enable row level security;

-- Vacancies are now embedded from the employer's page text where we have it (src/lib/matching/run.ts),
-- not only the feed's description: every vacancy is embedded again once.
delete from job_embeddings;
