-- Payments moved to Stripe (Managed Payments). The table keeps its name (paddle_checkouts: renaming it
-- would mean rewriting the database functions that use it). Each checkout now remembers Stripe's
-- Checkout Session (cs_…), so an older page still open can be closed before a new one is made (no
-- checkout paid twice), and when the done page saw it completed and its conversion was reported.
alter table paddle_checkouts add column if not exists stripe_session_id text;
alter table paddle_checkouts add column if not exists completed_at timestamptz;
alter table paddle_checkouts add column if not exists conversion_sent_at timestamptz;
create index if not exists paddle_checkouts_subscriber_open on paddle_checkouts (subscriber_id, created_at) where subscription_id is null and stripe_session_id is not null;
