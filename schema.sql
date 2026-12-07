-- Run this once in Supabase: SQL Editor -> New query -> paste -> Run
create table if not exists registrations (
  player_tag   text primary key,
  name         text not null,
  town_hall    int  not null,
  weight       int  not null default 0,
  assigned_clan text,
  discord      text,
  discord_id   text,
  auth_method  text not null default 'legacy',
  ownership_verified_at timestamptz,
  created_at   timestamptz not null default now()
);

-- Existing database? Run these migration statements in the Supabase SQL Editor.
alter table registrations add column if not exists discord text;
alter table registrations add column if not exists discord_id text;
alter table registrations add column if not exists auth_method text not null default 'legacy';
alter table registrations add column if not exists ownership_verified_at timestamptz;

-- Only your server (using the service key) touches this table.
alter table registrations enable row level security;
