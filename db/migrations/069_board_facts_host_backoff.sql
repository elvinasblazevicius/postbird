-- Facts read from a job board's listing page (closing date, grade, contract type, place), for vacancies
-- whose employer page can't be read (src/lib/feeds/board-links.ts). Kept per listing in board_links, and
-- per vacancy in jobs.board_facts so a re-import keeps them; the employer's own page still wins.
alter table board_links add column if not exists facts jsonb;
alter table board_links add column if not exists facts_checked_at timestamptz;
alter table jobs add column if not exists board_facts jsonb;

-- Websites that answered "too many requests" (or whose robots.txt couldn't be read for that reason):
-- not asked again until `until`, so the scheduled import doesn't spend its runs on them.
create table if not exists host_backoff (
  host text primary key,
  until timestamptz not null,
  reason text
);
alter table host_backoff enable row level security;

-- The vacancy's text says applications are taken until the post is filled, or on a rolling basis
-- (src/lib/until-filled.ts): shown as "Open until filled" instead of "No closing date given".
alter table jobs add column if not exists until_filled boolean not null default false;

-- Once: open listings whose closing date came from a recruitment system's UTC timestamp (UNDP's Oracle
-- "2026-12-30T04:59:00+00:00" is 23:59 New York on the 29th) or that lack a grade the system gives in a
-- field of its own (Oracle's "Grade"), and UNESCO's and the World Bank's pages: read again with the corrected
-- readers (closingDayOf in src/lib/feeds/dates.ts). A date one day earlier from the page replaces the stored one.
update jobs set page_checked_at = null, page_attempts = 0
 where status = 'active' and not is_demo and page_checked_at is not null
   and (apply_url ~* 'oraclecloud\.com' or apply_host ~* '(^|\.)(unesco\.org|worldbank\.org|worldbankgroup\.org|wbgcareers)');

-- Once: vacancy notices published as PDFs (NATO's) were skipped; they are now read for their closing date.
update jobs set page_checked_at = null, page_attempts = 0
 where status = 'active' and not is_demo and page_result = 'skipped' and apply_url ~* '\.pdf($|[?#])';
