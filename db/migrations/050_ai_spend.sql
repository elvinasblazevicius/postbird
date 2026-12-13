-- What the AI services cost, by month (src/lib/ai-credit.ts): the Claude API can't report the account's
-- remaining credit, so the admin page compares this month's spend with a budget. DeepSeek's balance is
-- read from its API and kept in settings ("deepseek_balance").
create table if not exists ai_spend (
  month date not null,
  provider text not null,
  usd numeric(12, 4) not null default 0,
  calls integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (month, provider)
);
alter table ai_spend enable row level security;
