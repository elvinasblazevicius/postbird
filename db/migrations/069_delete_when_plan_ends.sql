-- "Delete my account when my plan ends" (account page, and Admin → Subscribers): a member with a running paid
-- plan can't delete the account at once (Stripe would go on charging), so the plan is set to end at the end of its
-- period and the account is marked here; the daily job deletes it once the plan has ended (src/lib/delete-account.ts).
-- delete_requested_at: when it was asked for (a plan resumed in Stripe after this clears it, see writeSubscription);
-- delete_requested_by: who asked ('member' or 'admin'), only for the deletion's own record.
alter table subscribers add column if not exists delete_requested_at timestamptz;
alter table subscribers add column if not exists delete_requested_by text;
do $$ begin
  alter table subscribers add constraint subscribers_delete_requested_by check (delete_requested_by is null or delete_requested_by in ('member', 'admin'));
exception when duplicate_object then null;
end $$;
create index if not exists subscribers_delete_requested on subscribers (delete_requested_at) where delete_requested_at is not null;

-- When the member last asked for their CV to be matched again without replacing it (matches from anywhere, or
-- only in their searches' places): the account page says "taking longer than usual" only hours after that.
alter table subscriber_cvs add column if not exists match_asked_at timestamptz;
