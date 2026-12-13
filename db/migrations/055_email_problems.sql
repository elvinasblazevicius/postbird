-- Addresses that bounce for good or report our email as spam (the Resend webhook,
-- src/app/api/resend/webhook/route.ts): we stop emailing them, and remember why and when.
alter table subscribers add column if not exists email_problem text;
alter table subscribers add column if not exists email_problem_at timestamptz;
