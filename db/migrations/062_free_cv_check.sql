-- One free CV check for a confirmed subscriber without a plan (src/lib/matching/free-check.ts): the
-- AI compares their CV with the open vacancies for their saved search, once, and shows the three
-- best with what is met and what is missing. free_cv_check_at: when they asked (once per subscriber,
-- kept when the CV is deleted); free_cv_check_done_at: when the result was ready;
-- free_cv_check_count: how many vacancies were compared. New nullable columns: no table rewrite.
alter table subscribers add column if not exists free_cv_check_at timestamptz;
alter table subscribers add column if not exists free_cv_check_done_at timestamptz;
alter table subscribers add column if not exists free_cv_check_count integer;
create index if not exists subscribers_free_cv_check_idx on subscribers (free_cv_check_at) where free_cv_check_at is not null;
