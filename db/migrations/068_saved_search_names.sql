-- A name the member gives an alert ("Kenya data jobs"), shown instead of the description made from its
-- search (`label`) on the account page and as its heading in the alert emails. Empty = no name.
-- Trimmed and at most 80 characters in code (renameSavedSearch in src/lib/saved-searches.ts); the check
-- is a guard against anything else writing a longer one.
alter table saved_searches add column if not exists name text;
do $$ begin
  alter table saved_searches add constraint saved_searches_name_length check (name is null or char_length(name) between 1 and 80);
exception when duplicate_object then null;
end $$;
