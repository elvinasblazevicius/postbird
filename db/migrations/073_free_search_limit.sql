-- The free plan follows one saved search, Premium up to 50 (src/lib/saved-search-limit.ts). Everyone who signed up before
-- this change keeps the earlier free plan: up to 50 searches and the free CV check. The limit is kept by the site and by
-- the weekly email (which follows one search); the database's own cap stays 50 for all (migration 041), so what an ended
-- Premium plan leaves is kept, paused.
alter table subscribers add column if not exists early_member boolean;
update subscribers set early_member = true where early_member is null;
alter table subscribers alter column early_member set default false;
alter table subscribers alter column early_member set not null;
