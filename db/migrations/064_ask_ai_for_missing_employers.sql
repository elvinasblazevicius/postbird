-- Open listings still without an employer are read by the AI step again: many employers it named before
-- (EU agencies such as Eurojust and Europol) were not yet known organizations, so its answer was set aside.
update jobs set ai_checked_at = null
 where status = 'active' and organization_id is null and ai_checked_at is not null;
