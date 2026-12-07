-- IOM's vacancies (Oracle) are read again: the stated "Apply by" date can be a week before the
-- posting's end date, which the listings show now, and their full text (the "Internal" fields) was not
-- read for experience and languages (src/lib/feeds/vacancy-page.ts). Once; then the usual schedule.
update jobs set page_checked_at = null
 where status = 'active' and not is_demo and apply_url ilike '%.oraclecloud.com/%';
