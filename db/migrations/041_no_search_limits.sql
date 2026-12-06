-- No search limits to explain any more: everyone may keep as many saved searches as they like, free or
-- paid, up to a safety cap of 50 that nobody is told about (it only stops abuse). The weekly email has a
-- section for each search, like the daily alerts (src/lib/digest.ts); each email lists 50 vacancies at most.
create or replace function saved_searches_limit() returns trigger language plpgsql as $$
begin
  perform 1 from subscribers where id = new.subscriber_id for update;
  if (select count(*) from saved_searches where subscriber_id = new.subscriber_id) >= 50 then
    raise exception 'saved search limit reached' using errcode = 'P0001', hint = 'saved_searches_limit';
  end if;
  return new;
end $$;
