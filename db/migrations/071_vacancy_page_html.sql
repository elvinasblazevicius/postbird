-- The employer's own vacancy text with its paragraphs, headings and lists (src/lib/vacancy-text.ts), shown on the
-- vacancy's page: the feeds often give only a sentence or two, and the page then looked cut off. At most 60,000
-- characters; cleared when the vacancy is no longer open, like page_text.
alter table jobs add column if not exists page_html text;

-- Read the pages of open vacancies again so their text is kept: until now the text recruitment systems give
-- (UNDP, IOM, UNFPA…) was read for its dates and grade only. Pages closed to robots stay as they are. The import
-- reads a few hundred a run, newest first. Data only, safe to run more than once.
update jobs
   set page_checked_at = null, page_attempts = 0
 where status = 'active' and page_html is null
   and page_checked_at is not null and coalesce(page_result, '') not in ('blocked', 'skipped');
