-- "Why are you canceling?" (optional, one choice, on the account page's "Cancel plan"): stored with
-- the other messages (Admin → Feedback) as kind 'cancel', without the address: the message is the
-- chosen reason, and page says whether it was a free trial or a paid plan.
alter table feedback drop constraint if exists feedback_kind_check;
alter table feedback add constraint feedback_kind_check check (kind in ('feature', 'problem', 'other', 'contact', 'testimonial', 'cancel'));
