-- One-off, with the deploy that moves every email to expiring sign-in links (src/lib/account.ts): each
-- account's private token is replaced. Emails sent before this carried a lasting link built from it
-- (/account?t=…), which now stops working, and every browser signs in again once, with a sign-in link.
-- Nothing else is lost: searches, saved jobs, CVs and plans stay as they are. gen_random_uuid() is
-- Postgres's built-in cryptographically strong random source; two of them give 64 hex characters.
update subscribers
set manage_token = replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
