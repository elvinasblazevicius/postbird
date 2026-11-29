-- A plan given for free by the site owner (Admin → Subscribers → "Give a free plan"): billing_status 'active' with
-- no Paddle subscription, so it works like a paid plan (daily alerts, up to 20 searches) but nothing is ever charged,
-- revenue figures leave it out, and nothing is asked of Paddle for it. Cleared when the person starts a paid plan.
alter table subscribers add column if not exists plan_gift boolean not null default false;
