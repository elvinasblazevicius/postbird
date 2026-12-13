-- The straight-to-checkout link in the free weekly email (and the first email) is in an email people
-- forward. Finishing a checkout that started from it must not sign that browser in to the recipient's
-- account (the welcome email, sent to the address, carries the sign-in link). no_sign_in marks such a
-- link, and the checkout made from it. New columns with a default: no table rewrite.
alter table checkout_links add column if not exists no_sign_in boolean not null default false;
alter table paddle_checkouts add column if not exists no_sign_in boolean not null default false;
-- Weekly-email links already sent are marked too: they are the ones that last days, not hours
-- (weeklyCheckoutLinks; a link emailed on request lasts at most two days).
update checkout_links set no_sign_in = true where used_at is null and expires_at - created_at > interval '3 days';
