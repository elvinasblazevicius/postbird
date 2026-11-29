-- Open listings whose closing date came from a feed one day after the date the employer's own page states
-- (Workday's takedown date, or the same deadline read in another time zone): the employer's date is kept,
-- as the import now does (src/lib/feeds/enrich.ts).
update jobs set deadline = page_deadline, updated_at = now()
 where status = 'active' and page_deadline is not null and deadline = page_deadline + 1;
