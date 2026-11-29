-- Workday's second address (wd3.myworkdaysite.com, used by WFP) is now read through Workday's job data
-- (src/lib/feeds/vacancy-page.ts workdayApiUrl). Open listings there that lack a closing date or a place are
-- read again on the next import instead of waiting for the usual retry.
update jobs set page_checked_at = null, page_attempts = 0
 where status = 'active' and apply_url ~* '^https://wd[0-9]+[.]myworkdaysite[.]com/'
   and (deadline is null or country_code is null);
