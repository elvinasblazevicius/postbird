-- The site owner's internet connections, by day (src/lib/analytics.ts registerOwnerNetwork): a one-way
-- daily code made from the IP address alone. Visits from a connection the owner used that day aren't
-- counted, so the owner's phone or another browser on the same Wi-Fi is left out too.
alter table events add column if not exists net text;
create index if not exists events_net_idx on events (net) where net is not null;
create table if not exists owner_networks (
  net text primary key,
  seen_at timestamptz not null default now()
);
alter table owner_networks enable row level security;
