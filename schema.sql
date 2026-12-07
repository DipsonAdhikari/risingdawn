-- Run this once in Supabase: SQL Editor -> New query -> paste -> Run
create table if not exists registrations (
  player_tag   text primary key,
  name         text not null,
  town_hall    int  not null,
  weight       int  not null default 0,
  assigned_clan text,
  created_at   timestamptz not null default now()
);

-- Only your server (using the service key) touches this table.
alter table registrations enable row level security;
