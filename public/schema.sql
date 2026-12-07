-- Run this once in Supabase: SQL Editor -> New query -> paste -> Run
create table if not exists registrations (
  player_tag   text primary key,
  name         text not null,
  town_hall    int  not null,
  weight       int  not null default 0,
  assigned_clan text,
  created_at   timestamptz not null default now()
);

-- Optional: store each player's Discord username (used by bulk import).
-- Already created the table earlier? Run just this line:
alter table registrations add column if not exists discord text;

-- Only your server (using the service key) touches this table.
alter table registrations enable row level security;
