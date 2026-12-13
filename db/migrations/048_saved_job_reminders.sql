-- Premium's deadline reminder (src/lib/digest.ts): once, about 3 days before a saved vacancy closes,
-- unless the person has marked it applied (or further). reminded_at: when that reminder was sent.
alter table saved_jobs add column if not exists reminded_at timestamptz;
