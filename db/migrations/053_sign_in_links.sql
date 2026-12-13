-- Sign-in links (src/lib/account.ts): what "Email me my account link" now sends. Each works for 24 hours,
-- on any number of devices, and signs the browser in (it then remembers the account as before). Only a
-- hash of the link is kept, so the table can't be used to sign in. Alert emails no longer carry a link
-- that signs in: theirs only manages searches and emails (/alerts/manage, the unsubscribe token).
create table if not exists sign_in_links (
  hash text primary key,
  subscriber_id bigint not null references subscribers (id) on delete cascade,
  expires_at timestamptz not null
);
create index if not exists sign_in_links_subscriber_idx on sign_in_links (subscriber_id);
alter table sign_in_links enable row level security;
