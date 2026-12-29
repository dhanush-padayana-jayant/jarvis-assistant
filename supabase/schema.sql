-- Run once in the Supabase SQL editor (free project). Jarvis keeps all your reminders, to-dos and notes in one row.
create table if not exists jarvis_state (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
-- Row level security on with no policies: the public "anon" key can read nothing. Only the server's service key can.
alter table jarvis_state enable row level security;
