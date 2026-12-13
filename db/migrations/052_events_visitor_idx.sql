-- The concept test looks up whether an ad visitor joined early access within a day of arriving: a small
-- partial index for that, so page views (most of the table) don't pay for it and it builds almost at once.
create index if not exists events_waitlist_visitor_idx on events (visitor, created_at) where type = 'waitlist_signup';
