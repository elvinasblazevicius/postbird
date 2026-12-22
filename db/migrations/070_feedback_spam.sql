-- Messages from the contact and feedback forms that look like spam (src/lib/spam.ts): kept, listed apart in
-- Admin → Feedback, and not emailed.
alter table feedback add column if not exists spam boolean not null default false;
