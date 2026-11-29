-- The lowest education the vacancy asks for ("Secondary", "Bachelor's", "Master's", "PhD"), read by the AI from
-- the vacancy's text and kept only when its quote is in the text (src/lib/feeds/education.ts). education_checked_at:
-- when it was looked for (null: not yet), so each listing is read once.
alter table jobs add column if not exists min_education text;
alter table jobs add column if not exists education_checked_at timestamptz;
create index if not exists jobs_education_due on jobs (id) where status = 'active' and education_checked_at is null;
