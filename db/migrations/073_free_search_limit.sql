-- The free plan follows one saved search, Premium up to 50 (src/lib/saved-search-limit.ts). Everyone here before this
-- change keeps as many as they have now. Searches past the limit (a plan that ended) stay stored but are paused.
alter table subscribers add column if not exists free_search_limit smallint not null default 1;
update subscribers s set free_search_limit = least(50, (select count(*) from saved_searches x where x.subscriber_id = s.id))
where (select count(*) from saved_searches x where x.subscriber_id = s.id) > 1;

create or replace function saved_searches_limit() returns trigger language plpgsql as $$
declare allowed int;
begin
  select case when billing_status in ('trialing', 'active', 'past_due', 'paused') then 50 else free_search_limit end into allowed
    from subscribers where id = new.subscriber_id for update;
  if (select count(*) from saved_searches where subscriber_id = new.subscriber_id) >= coalesce(allowed, 1) then
    raise exception 'saved search limit reached' using errcode = 'P0001', hint = 'saved_searches_limit';
  end if;
  return new;
end $$;
