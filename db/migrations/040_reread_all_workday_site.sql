-- Every open listing on Workday's second address (wd3.myworkdaysite.com, WFP) is read once more with the
-- reader that now understands it: listings that already had a date and place from a job board's feed
-- (migration 038 re-read only those missing one) get the employer's own closing date (migration 039's rule).
update jobs set page_checked_at = null, page_attempts = 0
 where status = 'active' and apply_url ~* '^https://wd[0-9]+[.]myworkdaysite[.]com/';
