-- Production deploys on Netlify, recorded by the build itself (scripts/record-deploy.mjs), so the admin page can
-- show what deploys cost in Netlify credits this billing period (Netlify has no API for the credit balance).
create table if not exists netlify_deploys (
  deploy_id text primary key,
  at timestamptz not null default now()
);
alter table netlify_deploys enable row level security;
