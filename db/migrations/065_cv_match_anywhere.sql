-- CV matches follow the places in a member's saved searches (src/lib/jobs.ts cvMatchScope); a member can
-- choose to see CV matches from anywhere instead (Account → CV matching).
alter table subscribers add column if not exists cv_match_anywhere boolean not null default false;
